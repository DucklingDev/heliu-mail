import { config } from "../config.mjs";
import { decryptJson, encryptJson, randomId } from "../crypto.mjs";
import { repository } from "../db.mjs";
import { embedCidImages, localMessageId, parseAddress, stripHtml, truncate } from "./utils.mjs";
import { readSyncCursor, writeSyncCursor } from "./sync-cursor.mjs";

const graphBase = "https://graph.microsoft.com/v1.0";
const scopes = "openid profile email offline_access User.Read Mail.ReadWrite Mail.Send";
const authBase = () => `https://login.microsoftonline.com/${config.microsoft.tenant}/oauth2/v2.0`;

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message ?? payload.error_description ?? `Microsoft request failed (${response.status})`);
  return payload;
}

async function exchange(params) {
  return requestJson(`${authBase()}/token`, {
    method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams(params),
  });
}

function tokenFromPayload(payload, previous = {}) {
  return {
    accessToken: payload.access_token, refreshToken: payload.refresh_token ?? previous.refreshToken,
    expiresAt: Date.now() + Number(payload.expires_in ?? 3600) * 1000, scope: payload.scope ?? previous.scope,
  };
}

async function ensureAccess(account) {
  let credentials = decryptJson(account.credentialCipher);
  if (!credentials) throw new Error("Microsoft account credentials are missing");
  if (credentials.expiresAt > Date.now() + 60_000) return credentials;
  const payload = await exchange({
    client_id: config.microsoft.clientId, client_secret: config.microsoft.clientSecret,
    refresh_token: credentials.refreshToken, grant_type: "refresh_token", scope: scopes,
  });
  credentials = tokenFromPayload(payload, credentials);
  repository.upsertAccount(account.userId, { ...account, credentialCipher: encryptJson(credentials), lastSyncedAt: account.lastSyncedAt });
  return credentials;
}

async function api(account, path, options = {}) {
  const credentials = await ensureAccess(account);
  const url = /^https:\/\//i.test(path) ? path : `${graphBase}${path}`;
  return requestJson(url, {
    ...options,
    headers: { authorization: `Bearer ${credentials.accessToken}`, "content-type": "application/json", ...options.headers },
  });
}

async function loadAttachments(account, messageId) {
  const attachments = [];
  let nextPage = `/me/messages/${encodeURIComponent(messageId)}/attachments?$top=100`;
  while (nextPage) {
    const result = await api(account, nextPage);
    for (const [index, attachment] of (result.value ?? []).entries()) {
      if (!attachment.contentBytes) continue;
      attachments.push({
        filename: attachment.name || `attachment-${attachments.length + index + 1}`,
        mimeType: attachment.contentType || "application/octet-stream",
        disposition: attachment.isInline ? "inline" : "attachment",
        contentId: attachment.contentId || null,
        content: Buffer.from(attachment.contentBytes, "base64"),
      });
    }
    nextPage = result["@odata.nextLink"] ?? "";
  }
  return attachments;
}

function normalize(accountId, raw, attachments = []) {
  const sender = parseAddress(raw.from?.emailAddress ? `${raw.from.emailAddress.name} <${raw.from.emailAddress.address}>` : "");
  const html = raw.body?.contentType?.toLowerCase() === "html" ? raw.body.content : "";
  const text = html ? stripHtml(html) : (raw.body?.content ?? raw.bodyPreview ?? "");
  return {
    id: localMessageId(accountId, raw.id), accountId, providerId: raw.id, threadId: raw.conversationId,
    senderName: sender.name, senderEmail: sender.email,
    recipients: (raw.toRecipients ?? []).map((recipient) => recipient.emailAddress?.address).filter(Boolean),
    subject: raw.subject || "(无主题)", preview: raw.bodyPreview || truncate(text), bodyText: text,
    bodyHtml: html ? embedCidImages(html, attachments) : null,
    receivedAt: raw.receivedDateTime, isRead: Boolean(raw.isRead), isStarred: raw.flag?.flagStatus === "flagged",
    hasAttachments: Boolean(attachments.length), attachments, labels: raw.categories ?? [],
  };
}

export const microsoftProvider = {
  id: "microsoft",
  authorizationUrl(state) {
    const params = new URLSearchParams({
      client_id: config.microsoft.clientId, response_type: "code", redirect_uri: config.microsoft.redirectUri,
      response_mode: "query", scope: scopes, state,
    });
    return `${authBase()}/authorize?${params}`;
  },
  async connect(code) {
    const payload = await exchange({
      client_id: config.microsoft.clientId, client_secret: config.microsoft.clientSecret, code,
      redirect_uri: config.microsoft.redirectUri, grant_type: "authorization_code", scope: scopes,
    });
    const credentials = tokenFromPayload(payload);
    const me = await requestJson(`${graphBase}/me?$select=displayName,mail,userPrincipalName`, { headers: { authorization: `Bearer ${credentials.accessToken}` } });
    return {
      id: randomId("acct"), provider: "microsoft", email: me.mail || me.userPrincipalName,
      displayName: me.displayName ? `${me.displayName} · Microsoft` : "Microsoft 365", status: "connected", color: "blue",
      unreadCount: 0, credentialCipher: encryptJson(credentials),
    };
  },
  async sync(account, onMessage = () => {}) {
    const fields = "id,conversationId,subject,from,toRecipients,receivedDateTime,bodyPreview,body,isRead,flag,hasAttachments,categories";
    const previous = readSyncCursor(account.syncCursor, "microsoft");
    let nextPage = `/me/mailFolders/inbox/messages?$top=100&$orderby=receivedDateTime desc&$select=${fields}`;
    let newest = null;
    let imported = 0;

    while (nextPage) {
      const result = await api(account, nextPage);
      const records = result.value ?? [];
      if (!newest) newest = records[0]?.id ?? previous.newest;
      const previousIndex = previous.historyComplete && previous.newest
        ? records.findIndex((record) => record.id === previous.newest)
        : -1;
      const pending = previousIndex >= 0 ? records.slice(0, previousIndex) : records;
      for (const record of pending) {
        const needsAttachments = Boolean(record.hasAttachments)
          || /\bcid:/i.test(record.body?.content ?? "");
        const attachments = needsAttachments ? await loadAttachments(account, record.id) : [];
        await onMessage(normalize(account.id, record, attachments));
        imported += 1;
      }
      nextPage = previousIndex >= 0 ? "" : (result["@odata.nextLink"] ?? "");
    }

    return { count: imported, cursor: writeSyncCursor("microsoft", newest) };
  },
  async action(account, providerId, action, value) {
    if (action === "archive") {
      await api(account, `/me/messages/${encodeURIComponent(providerId)}/move`, { method: "POST", body: JSON.stringify({ destinationId: "deleteditems" }) });
      return;
    }
    const body = action === "read" ? { isRead: Boolean(value) } : action === "star" ? { flag: { flagStatus: value ? "flagged" : "notFlagged" } } : null;
    if (body) await api(account, `/me/messages/${encodeURIComponent(providerId)}`, { method: "PATCH", body: JSON.stringify(body) });
  },
  async send(account, message) {
    return api(account, "/me/sendMail", {
      method: "POST",
      body: JSON.stringify({
        message: {
          subject: message.subject,
          body: { contentType: "Text", content: message.body },
          toRecipients: message.to.map((address) => ({ emailAddress: { address } })),
        },
        saveToSentItems: true,
      }),
    });
  },
};
