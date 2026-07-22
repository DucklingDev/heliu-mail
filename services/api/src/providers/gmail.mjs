import { config } from "../config.mjs";
import { decryptJson, encryptJson, randomId } from "../crypto.mjs";
import { repository } from "../db.mjs";
import { decodeBase64Url, encodeBase64Url, headerMap, localMessageId, parseAddress, stripHtml, truncate } from "./utils.mjs";

const authBase = "https://accounts.google.com/o/oauth2/v2/auth";
const tokenUrl = "https://oauth2.googleapis.com/token";
const apiBase = "https://gmail.googleapis.com/gmail/v1/users/me";

async function requestJson(url, options = {}) {
  const response = await fetch(url, options);
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error?.message ?? payload.error_description ?? `Google request failed (${response.status})`);
  return payload;
}

function tokenFromPayload(payload, previous = {}) {
  return {
    accessToken: payload.access_token,
    refreshToken: payload.refresh_token ?? previous.refreshToken,
    expiresAt: Date.now() + Number(payload.expires_in ?? 3600) * 1000,
    scope: payload.scope ?? previous.scope,
  };
}

async function exchange(params) {
  return requestJson(tokenUrl, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params),
  });
}

async function ensureAccess(account) {
  let credentials = decryptJson(account.credentialCipher);
  if (!credentials) throw new Error("Gmail account credentials are missing");
  if (credentials.expiresAt > Date.now() + 60_000) return credentials;
  const payload = await exchange({
    client_id: config.google.clientId,
    client_secret: config.google.clientSecret,
    refresh_token: credentials.refreshToken,
    grant_type: "refresh_token",
  });
  credentials = tokenFromPayload(payload, credentials);
  repository.upsertAccount({ ...account, credentialCipher: encryptJson(credentials), lastSyncedAt: account.lastSyncedAt });
  return credentials;
}

async function api(account, path, options = {}) {
  const credentials = await ensureAccess(account);
  return requestJson(`${apiBase}${path}`, {
    ...options,
    headers: { authorization: `Bearer ${credentials.accessToken}`, "content-type": "application/json", ...options.headers },
  });
}

function findBody(payload) {
  if (!payload) return { html: "", text: "" };
  if (payload.body?.data) {
    const value = decodeBase64Url(payload.body.data);
    return payload.mimeType === "text/html" ? { html: value, text: stripHtml(value) } : { html: "", text: value };
  }
  let html = "";
  let text = "";
  for (const part of payload.parts ?? []) {
    const found = findBody(part);
    html ||= found.html;
    text ||= found.text;
  }
  return { html, text: text || stripHtml(html) };
}

function normalize(accountId, raw) {
  const headers = headerMap(raw.payload?.headers);
  const sender = parseAddress(headers.from);
  const body = findBody(raw.payload);
  return {
    id: localMessageId(accountId, raw.id), accountId, providerId: raw.id, threadId: raw.threadId,
    senderName: sender.name, senderEmail: sender.email, recipients: [headers.to].filter(Boolean),
    subject: headers.subject || "(无主题)", preview: raw.snippet || truncate(body.text), bodyHtml: body.html || null,
    bodyText: body.text, receivedAt: new Date(Number(raw.internalDate || Date.now())).toISOString(),
    isRead: !raw.labelIds?.includes("UNREAD"), isStarred: raw.labelIds?.includes("STARRED"),
    hasAttachments: Boolean((raw.payload?.parts ?? []).some((part) => part.filename)), labels: raw.labelIds ?? [],
  };
}

export const gmailProvider = {
  id: "gmail",
  authorizationUrl(state) {
    const params = new URLSearchParams({
      client_id: config.google.clientId, redirect_uri: config.google.redirectUri, response_type: "code",
      access_type: "offline", prompt: "consent", state,
      scope: "openid email https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.send",
    });
    return `${authBase}?${params}`;
  },
  async connect(code) {
    const payload = await exchange({
      code, client_id: config.google.clientId, client_secret: config.google.clientSecret,
      redirect_uri: config.google.redirectUri, grant_type: "authorization_code",
    });
    const credentials = tokenFromPayload(payload);
    const profile = await requestJson(`${apiBase}/profile`, { headers: { authorization: `Bearer ${credentials.accessToken}` } });
    return {
      id: randomId("acct"), provider: "gmail", email: profile.emailAddress, displayName: "工作 Gmail",
      status: "connected", color: "teal", unreadCount: 0, credentialCipher: encryptJson(credentials),
    };
  },
  async sync(account) {
    const list = await api(account, "/messages?maxResults=40&labelIds=INBOX");
    const messages = [];
    for (let index = 0; index < (list.messages ?? []).length; index += 8) {
      const chunk = list.messages.slice(index, index + 8);
      const records = await Promise.all(chunk.map((message) => api(account, `/messages/${message.id}?format=full`)));
      messages.push(...records.map((record) => normalize(account.id, record)));
    }
    for (const message of messages) repository.upsertMessage(message);
    const newest = messages[0]?.providerId ?? account.syncCursor;
    repository.updateAccountSync(account.id, newest, "connected");
    return { count: messages.length, cursor: newest };
  },
  async action(account, providerId, action, value) {
    const addLabelIds = [];
    const removeLabelIds = [];
    if (action === "archive") removeLabelIds.push("INBOX");
    if (action === "read") (value ? removeLabelIds : addLabelIds).push("UNREAD");
    if (action === "star") (value ? addLabelIds : removeLabelIds).push("STARRED");
    if (addLabelIds.length || removeLabelIds.length) {
      await api(account, `/messages/${providerId}/modify`, { method: "POST", body: JSON.stringify({ addLabelIds, removeLabelIds }) });
    }
  },
  async send(account, message) {
    const headers = [
      `From: ${account.email}`, `To: ${message.to.join(", ")}`, `Subject: ${message.subject}`,
      "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8", "Content-Transfer-Encoding: 8bit",
    ];
    if (message.inReplyTo) headers.push(`In-Reply-To: ${message.inReplyTo}`, `References: ${message.inReplyTo}`);
    const raw = encodeBase64Url(`${headers.join("\r\n")}\r\n\r\n${message.body}`);
    return api(account, "/messages/send", { method: "POST", body: JSON.stringify({ raw, threadId: message.threadId || undefined }) });
  },
};
