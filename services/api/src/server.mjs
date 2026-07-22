import http from "node:http";
import { URL } from "node:url";
import { config, providerConfigured } from "./config.mjs";
import { randomId, randomState } from "./crypto.mjs";
import { repository } from "./db.mjs";
import { providerFor } from "./providers/index.mjs";

function corsHeaders(origin) {
  const allowed = origin === config.webOrigin || origin === "http://localhost:5173" || origin === "http://127.0.0.1:5173";
  return {
    "access-control-allow-origin": allowed ? origin : config.webOrigin,
    "access-control-allow-methods": "GET,POST,PATCH,OPTIONS",
    "access-control-allow-headers": "content-type,x-heliu-user-id",
    "access-control-allow-credentials": "true",
    vary: "Origin",
  };
}

function send(res, status, payload, origin = config.webOrigin, headers = {}) {
  const body = payload == null ? "" : JSON.stringify(payload);
  res.writeHead(status, { "content-type": "application/json; charset=utf-8", ...corsHeaders(origin), ...headers });
  res.end(body);
}

function redirect(res, location, origin) {
  res.writeHead(302, { location, ...corsHeaders(origin) });
  res.end();
}

async function bodyJson(req) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 1_000_000) throw new Error("Request body is too large");
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function currentUser(req) {
  if (config.authMode === "trusted-header") {
    const userId = req.headers["x-heliu-user-id"];
    if (!userId) return null;
    return { id: String(userId), name: String(req.headers["x-heliu-user-name"] ?? "团队成员") };
  }
  return { id: "user_lin", name: "林禾" };
}

function requireUser(req) {
  const user = currentUser(req);
  if (!user) {
    const error = new Error("Authentication required");
    error.status = 401;
    throw error;
  }
  return user;
}

function bootstrap() {
  const accounts = repository.accounts();
  const messages = repository.messages({ limit: 60 });
  const selected = messages[0] ? repository.message(messages[0].id) : null;
  return {
    mode: config.authMode === "demo" ? "demo" : "connected",
    user: { id: "user_lin", name: "林禾", email: "linhe@heliu.team" },
    teamMembers: [
      { id: "user_lin", name: "林禾", initials: "林" },
      { id: "user_zhou", name: "周恺", initials: "周" },
      { id: "user_su", name: "苏妍", initials: "苏" },
    ],
    providerAvailability: {
      gmail: providerConfigured("gmail"), microsoft: providerConfigured("microsoft"), qq: true,
    },
    accounts, messages, selected,
  };
}

async function route(req, res) {
  const origin = req.headers.origin ?? config.webOrigin;
  if (req.method === "OPTIONS") return send(res, 204, null, origin);
  const url = new URL(req.url, config.publicApiUrl);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    return send(res, 200, { ok: true, service: "heliu-api", mode: config.authMode, time: new Date().toISOString() }, origin);
  }
  if (req.method === "GET" && path === "/api/v1/bootstrap") {
    requireUser(req);
    return send(res, 200, bootstrap(), origin);
  }
  if (req.method === "GET" && path === "/api/v1/accounts") {
    requireUser(req);
    return send(res, 200, { accounts: repository.accounts() }, origin);
  }
  if (req.method === "GET" && path === "/api/v1/messages") {
    requireUser(req);
    const messages = repository.messages({
      accountId: url.searchParams.get("account") || undefined,
      filter: url.searchParams.get("filter") || undefined,
      query: url.searchParams.get("q") || undefined,
      limit: url.searchParams.get("limit") || 60,
    });
    return send(res, 200, { messages }, origin);
  }
  const messageMatch = path.match(/^\/api\/v1\/messages\/([^/]+)$/);
  if (req.method === "GET" && messageMatch) {
    requireUser(req);
    const message = repository.message(decodeURIComponent(messageMatch[1]));
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    return send(res, 200, { message }, origin);
  }
  const actionMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/actions$/);
  if (req.method === "POST" && actionMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(actionMatch[1]);
    const message = repository.message(id);
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    const payload = await bodyJson(req);
    const changes = {};
    if (payload.action === "archive") changes.isArchived = true;
    if (payload.action === "read") changes.isRead = Boolean(payload.value);
    if (payload.action === "star") changes.isStarred = Boolean(payload.value);
    if (payload.action === "snooze") changes.isSnoozed = Boolean(payload.value ?? true);
    const updated = repository.patchMessage(id, changes);
    repository.addActivity({ id: randomId("activity"), messageId: id, actorName: user.name, action: payload.action, createdAt: new Date().toISOString() });
    const account = repository.account(message.accountId);
    if (account?.credentialCipher && ["archive", "read", "star"].includes(payload.action)) {
      providerFor(account.provider).action(account, message.providerId, payload.action, payload.value).catch((error) => console.error("provider action", error.message));
    }
    return send(res, 200, { message: updated }, origin);
  }
  const assignMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/assignment$/);
  if (req.method === "POST" && assignMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(assignMatch[1]);
    const payload = await bodyJson(req);
    const message = repository.patchMessage(id, { ownerId: payload.ownerId || null });
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    repository.addActivity({ id: randomId("activity"), messageId: id, actorName: user.name, action: payload.ownerId ? "assigned" : "unassigned", createdAt: new Date().toISOString() });
    return send(res, 200, { message }, origin);
  }
  const noteMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/notes$/);
  if (req.method === "POST" && noteMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(noteMatch[1]);
    const payload = await bodyJson(req);
    if (!payload.body?.trim()) return send(res, 400, { error: "备注不能为空" }, origin);
    const note = { id: randomId("note"), messageId: id, authorName: user.name, body: payload.body.trim(), createdAt: new Date().toISOString() };
    repository.addNote(note);
    repository.addActivity({ id: randomId("activity"), messageId: id, actorName: user.name, action: "noted", createdAt: note.createdAt });
    return send(res, 201, { note, message: repository.message(id) }, origin);
  }
  const replyMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/reply$/);
  if (req.method === "POST" && replyMatch) {
    requireUser(req);
    const id = decodeURIComponent(replyMatch[1]);
    const message = repository.message(id);
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    const payload = await bodyJson(req);
    if (!payload.body?.trim()) return send(res, 400, { error: "回复内容不能为空" }, origin);
    const account = repository.account(message.accountId);
    if (!account?.credentialCipher) return send(res, 202, { queued: true, demo: true, message: "演示模式已记录回复" }, origin);
    await providerFor(account.provider).send(account, {
      to: [message.senderEmail], subject: message.subject.startsWith("Re:") ? message.subject : `Re: ${message.subject}`,
      body: payload.body.trim(), threadId: message.threadId,
    });
    return send(res, 202, { queued: true, demo: false }, origin);
  }
  if (req.method === "POST" && path === "/api/v1/messages/send") {
    requireUser(req);
    const payload = await bodyJson(req);
    const account = repository.account(payload.accountId);
    if (!account) return send(res, 404, { error: "发件账号不存在" }, origin);
    if (!payload.to?.length || !payload.subject || !payload.body) return send(res, 400, { error: "收件人、主题和正文均不能为空" }, origin);
    if (!account.credentialCipher) return send(res, 202, { queued: true, demo: true }, origin);
    await providerFor(account.provider).send(account, payload);
    return send(res, 202, { queued: true, demo: false }, origin);
  }
  if (req.method === "POST" && path === "/api/v1/accounts/qq") {
    requireUser(req);
    const payload = await bodyJson(req);
    const account = providerFor("qq").connect(payload);
    repository.upsertAccount(account);
    try {
      await providerFor("qq").test(repository.account(account.id));
    } catch (error) {
      repository.updateAccountSync(account.id, null, "error");
      return send(res, 400, { error: `QQ 邮箱连接失败：${error.message}` }, origin);
    }
    return send(res, 201, { account: repository.account(account.id) }, origin);
  }
  const syncMatch = path.match(/^\/api\/v1\/accounts\/([^/]+)\/sync$/);
  if (req.method === "POST" && syncMatch) {
    requireUser(req);
    const account = repository.account(decodeURIComponent(syncMatch[1]));
    if (!account) return send(res, 404, { error: "账号不存在" }, origin);
    if (!account.credentialCipher) return send(res, 202, { demo: true, count: 0, message: "演示账号无需同步" }, origin);
    const result = await providerFor(account.provider).sync(account);
    if (result.messages) for (const message of result.messages) repository.upsertMessage(message);
    repository.updateAccountSync(account.id, result.cursor, "connected");
    return send(res, 200, { ...result, demo: false }, origin);
  }
  const oauthStart = path.match(/^\/api\/v1\/oauth\/(google|microsoft)\/start$/);
  if (req.method === "GET" && oauthStart) {
    requireUser(req);
    const providerId = oauthStart[1] === "google" ? "gmail" : "microsoft";
    if (!providerConfigured(providerId)) return send(res, 503, { error: `${providerId} OAuth 尚未配置` }, origin);
    const state = randomState();
    const returnTo = url.searchParams.get("returnTo") || config.webOrigin;
    repository.saveOAuthState(state, providerId, returnTo);
    return redirect(res, providerFor(providerId).authorizationUrl(state), origin);
  }
  const oauthCallback = path.match(/^\/api\/v1\/oauth\/(google|microsoft)\/callback$/);
  if (req.method === "GET" && oauthCallback) {
    const providerId = oauthCallback[1] === "google" ? "gmail" : "microsoft";
    const stateRecord = repository.consumeOAuthState(url.searchParams.get("state"), providerId);
    if (!stateRecord) return send(res, 400, { error: "OAuth state 已失效，请重试" }, origin);
    if (url.searchParams.get("error")) return redirect(res, `${stateRecord.return_to}?connect=cancelled`, origin);
    const account = await providerFor(providerId).connect(url.searchParams.get("code"));
    repository.upsertAccount(account);
    providerFor(providerId).sync(repository.account(account.id)).catch((error) => console.error("initial sync", error.message));
    return redirect(res, `${stateRecord.return_to}?connect=success`, origin);
  }
  return send(res, 404, { error: "Not found" }, origin);
}

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (error) {
    console.error(error);
    send(res, error.status ?? 500, { error: error.message ?? "服务器错误" }, req.headers.origin ?? config.webOrigin);
  }
});

server.listen(config.port, config.host, () => {
  console.log(`合流 API running at http://${config.host}:${config.port}`);
  if (config.tokenEncryptionKey === "development-only-key-change-me") console.warn("TOKEN_ENCRYPTION_KEY is using the development default");
});

export { server };
