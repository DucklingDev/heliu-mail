import http from "node:http";
import { URL } from "node:url";
import { config, providerConfigured } from "./config.mjs";
import {
  createSessionToken,
  hashPassword,
  hashSessionToken,
  normalizeEmail,
  verifyPassword,
} from "./auth.mjs";
import { decryptJson, encryptJson, randomId, randomState } from "./crypto.mjs";
import { repository } from "./db.mjs";
import { providerFor } from "./providers/index.mjs";
import {
  accountSyncIsDue,
  allowedAutoSyncIntervals,
  normalizeAutoSyncSettings,
} from "./sync-policy.mjs";
import {
  aiTranslationLanguages,
  normalizeAiSettings,
  publicAiSettings,
  removeAiProvider,
  runAiTask,
  saveAiProvider,
} from "./ai.mjs";

const sessionCookieName = "heliu_session";
const oauthSettingKeys = {
  google: "oauth.google",
  microsoft: "oauth.microsoft",
};
const environmentOAuth = {
  google: Boolean(config.google.clientId || config.google.clientSecret),
  microsoft: Boolean(config.microsoft.clientId || config.microsoft.clientSecret),
};

function oauthRuntimeConfig(provider) {
  return provider === "google" ? config.google : config.microsoft;
}

function providerIdForOAuth(provider) {
  return provider === "google" ? "gmail" : "microsoft";
}

function hydrateOAuthSettings() {
  for (const provider of Object.keys(oauthSettingKeys)) {
    const valueCipher = repository.settingCipher(oauthSettingKeys[provider]);
    if (!valueCipher) continue;
    try {
      const saved = decryptJson(valueCipher);
      const target = oauthRuntimeConfig(provider);
      if (typeof saved?.clientId === "string") target.clientId = saved.clientId;
      if (typeof saved?.clientSecret === "string") target.clientSecret = saved.clientSecret;
      if (provider === "microsoft" && typeof saved?.tenant === "string") target.tenant = saved.tenant || "common";
    } catch (error) {
      console.error(`Unable to decrypt ${provider} OAuth settings:`, error.message);
    }
  }
}

function oauthSummary(provider) {
  const target = oauthRuntimeConfig(provider);
  const stored = Boolean(repository.settingCipher(oauthSettingKeys[provider]));
  return {
    configured: providerConfigured(providerIdForOAuth(provider)),
    clientId: target.clientId,
    hasClientSecret: Boolean(target.clientSecret),
    redirectUri: target.redirectUri,
    source: stored ? "database" : environmentOAuth[provider] ? "environment" : "none",
    ...(provider === "microsoft" ? { tenant: target.tenant || "common" } : {}),
  };
}

function featureSettingKey(userId) {
  return `features.ui:${userId}`;
}

function featureSummary(userId) {
  const valueCipher = repository.settingCipher(featureSettingKey(userId));
  if (!valueCipher) return { assignment: false };
  try {
    const saved = decryptJson(valueCipher);
    return { assignment: Boolean(saved?.assignment) };
  } catch (error) {
    console.error("Unable to decrypt feature settings:", error.message);
    return { assignment: false };
  }
}

function autoSyncSettingKey(userId) {
  return `sync.auto:${userId}`;
}

export function autoSyncSettingsSummary(userId) {
  const valueCipher = repository.settingCipher(autoSyncSettingKey(userId));
  if (!valueCipher) return normalizeAutoSyncSettings();
  try {
    return normalizeAutoSyncSettings(decryptJson(valueCipher));
  } catch (error) {
    console.error("Unable to decrypt automatic sync settings:", error.message);
    return normalizeAutoSyncSettings();
  }
}

function aiSettingKey(userId) {
  return `ai.providers:${userId}`;
}

function aiSettingsForUser(userId) {
  const valueCipher = repository.settingCipher(aiSettingKey(userId));
  if (!valueCipher) return normalizeAiSettings();
  try {
    return normalizeAiSettings(decryptJson(valueCipher));
  } catch (error) {
    console.error("Unable to decrypt AI settings:", error.message);
    return normalizeAiSettings();
  }
}

function saveAiSettingsForUser(userId, settings) {
  repository.setSettingCipher(aiSettingKey(userId), encryptJson(settings));
  return settings;
}

function aiBootstrapSummary(userId) {
  const settings = publicAiSettings(aiSettingsForUser(userId));
  const active = settings.providers[settings.activeProvider];
  return {
    configured: settings.configured,
    activeProvider: settings.activeProvider,
    providerLabel: active?.label ?? "",
    model: active?.model ?? "",
  };
}

hydrateOAuthSettings();

function corsHeaders(origin) {
  const headers = {
    "access-control-allow-methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "access-control-allow-headers": "content-type,x-heliu-user-id,x-heliu-user-name,x-heliu-user-email,x-heliu-user-role",
    "access-control-allow-credentials": "true",
    vary: "Origin",
  };
  if (origin && config.webOrigins.includes(origin)) headers["access-control-allow-origin"] = origin;
  return headers;
}

function send(res, status, payload, origin, headers = {}) {
  const body = payload == null ? "" : JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    ...corsHeaders(origin),
    ...headers,
  });
  res.end(body);
}

function sendAttachment(res, attachment, origin, { download = false } = {}) {
  const filename = String(attachment.filename || "attachment").replace(/[\r\n]/g, " ");
  const encodedFilename = encodeURIComponent(filename).replace(/['()]/g, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`);
  const mimeType = /^[\w.+-]+\/[\w.+-]+$/i.test(attachment.mimeType)
    ? attachment.mimeType
    : "application/octet-stream";
  const disposition = !download && mimeType.startsWith("image/") ? "inline" : "attachment";
  res.writeHead(200, {
    "content-type": mimeType,
    "content-length": attachment.content.byteLength,
    "content-disposition": `${disposition}; filename*=UTF-8''${encodedFilename}`,
    "cache-control": "private, max-age=31536000, immutable",
    "x-content-type-options": "nosniff",
    ...corsHeaders(origin),
  });
  res.end(attachment.content);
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
    if (size > 1_000_000) throw Object.assign(new Error("请求内容过大"), { status: 413 });
    chunks.push(chunk);
  }
  if (!chunks.length) return {};
  try {
    return JSON.parse(Buffer.concat(chunks).toString("utf8"));
  } catch {
    throw Object.assign(new Error("请求内容不是有效的 JSON"), { status: 400 });
  }
}

function parseCookies(req) {
  const cookies = {};
  for (const item of String(req.headers.cookie ?? "").split(";")) {
    const index = item.indexOf("=");
    if (index < 1) continue;
    const key = item.slice(0, index).trim();
    const value = item.slice(index + 1).trim();
    cookies[key] = decodeURIComponent(value);
  }
  return cookies;
}

function sessionCookie(token, { clear = false } = {}) {
  const parts = [
    `${sessionCookieName}=${clear ? "" : encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
  ];
  if (clear) {
    parts.push("Max-Age=0", "Expires=Thu, 01 Jan 1970 00:00:00 GMT");
  } else {
    parts.push(`Max-Age=${config.sessionDays * 24 * 60 * 60}`);
  }
  if (config.cookieSecure) parts.push("Secure");
  return parts.join("; ");
}

function issueSession(userId) {
  const token = createSessionToken();
  repository.createSession({
    id: randomId("session"),
    userId,
    tokenHash: hashSessionToken(token),
    expiresAt: new Date(Date.now() + config.sessionDays * 24 * 60 * 60 * 1000).toISOString(),
  });
  return token;
}

function currentUser(req) {
  if (config.authMode === "trusted-header") {
    const userId = req.headers["x-heliu-user-id"];
    if (!userId) return null;
    return {
      id: String(userId),
      name: String(req.headers["x-heliu-user-name"] ?? "用户"),
      email: String(req.headers["x-heliu-user-email"] ?? ""),
      role: req.headers["x-heliu-user-role"] === "admin" ? "admin" : "user",
    };
  }
  const token = parseCookies(req)[sessionCookieName];
  return token ? repository.userForSession(hashSessionToken(token)) : null;
}

function requireUser(req) {
  const user = currentUser(req);
  if (!user) throw Object.assign(new Error("请先登录"), { status: 401 });
  return user;
}

function requireAdmin(req) {
  const user = requireUser(req);
  if (user.role !== "admin") {
    throw Object.assign(new Error("只有管理员可以访问全局 OAuth 配置"), { status: 403 });
  }
  return user;
}

function safeReturnTo(value) {
  try {
    const target = new URL(value);
    return config.webOrigins.includes(target.origin) ? target.origin : config.webOrigin;
  } catch {
    return config.webOrigin;
  }
}

function bootstrap(user) {
  const accounts = repository.accounts(user.id);
  const messagePage = repository.messages(user.id, { limit: 61 });
  const messages = messagePage.slice(0, 60);
  const selected = messages[0] ? repository.message(user.id, messages[0].id) : null;
  return {
    mode: "connected",
    user,
    teamMembers: [{ id: user.id, name: user.name, initials: user.name.slice(0, 1).toUpperCase() }],
    providerAvailability: {
      gmail: providerConfigured("gmail"),
      microsoft: providerConfigured("microsoft"),
      qq: true,
    },
    features: featureSummary(user.id),
    ai: aiBootstrapSummary(user.id),
    accounts,
    messages,
    hasMore: messagePage.length > messages.length,
    revision: repository.mailRevision(user.id),
    selected,
  };
}

const accountSyncJobs = new Map();
const autoSyncRuntime = new Map();
const qqWatchers = new Map();
let autoSyncTimer = null;
let autoSyncCycleJob = null;

function runtimeFor(userId) {
  if (!autoSyncRuntime.has(userId)) {
    autoSyncRuntime.set(userId, {
      running: false,
      lastCycleAt: null,
      lastSuccessAt: null,
      lastError: null,
    });
  }
  return autoSyncRuntime.get(userId);
}

export async function syncConnectedAccount(userId, account, provider = providerFor(account.provider)) {
  const jobKey = `${userId}:${account.id}`;
  if (accountSyncJobs.has(jobKey)) return accountSyncJobs.get(jobKey);
  const job = (async () => {
    repository.updateAccountStatus(userId, account.id, "syncing");
    try {
      let imported = 0;
      const saveMessage = async (message) => {
        repository.upsertMessage(userId, message);
        imported += 1;
      };
      const result = await provider.sync(account, saveMessage);
      const messages = Array.isArray(result.messages) ? result.messages : [];
      for (const message of messages) await saveMessage(message);
      repository.updateAccountSync(userId, account.id, result.cursor, "connected");
      return { imported, cursor: result.cursor ?? null };
    } catch (error) {
      repository.updateAccountStatus(userId, account.id, "error");
      throw error;
    }
  })();
  accountSyncJobs.set(jobKey, job);
  try {
    return await job;
  } finally {
    accountSyncJobs.delete(jobKey);
  }
}

function waitForRetry(milliseconds, signal) {
  return new Promise((resolve) => {
    const timer = setTimeout(resolve, milliseconds);
    signal?.addEventListener("abort", () => {
      clearTimeout(timer);
      resolve();
    }, { once: true });
  });
}

async function runQqWatcher(account, watcher) {
  let retryMs = 5_000;
  const provider = providerFor("qq");
  const syncCurrentMailbox = async () => {
    const current = repository.account(account.userId, account.id);
    if (!current || watcher.controller.signal.aborted) return;
    const runtime = runtimeFor(account.userId);
    runtime.running = true;
    try {
      await syncConnectedAccount(account.userId, current);
      runtime.lastSuccessAt = new Date().toISOString();
      runtime.lastError = null;
    } catch (error) {
      runtime.lastError = error.message ?? "QQ 邮箱自动同步失败";
    } finally {
      runtime.running = false;
    }
  };
  while (!watcher.controller.signal.aborted) {
    try {
      watcher.ready = false;
      await provider.watch(account, syncCurrentMailbox, {
        signal: watcher.controller.signal,
        refreshMs: config.qqIdleRefreshMs,
        onReady: () => {
          watcher.ready = true;
          retryMs = 5_000;
          const runtime = runtimeFor(account.userId);
          if (runtime.lastError?.startsWith("QQ 实时连接正在重试")) runtime.lastError = null;
          void syncCurrentMailbox();
        },
      });
      watcher.ready = false;
    } catch (error) {
      watcher.ready = false;
      if (watcher.controller.signal.aborted || error.name === "AbortError") break;
      runtimeFor(account.userId).lastError = `QQ 实时连接正在重试：${error.message}`;
    }
    if (!watcher.controller.signal.aborted) {
      await waitForRetry(retryMs, watcher.controller.signal);
      retryMs = Math.min(retryMs * 2, 60_000);
    }
  }
}

function reconcileQqWatchers(accounts) {
  const desired = new Map();
  for (const account of accounts) {
    if (account.provider !== "qq" || !autoSyncSettingsSummary(account.userId).enabled) continue;
    desired.set(`${account.userId}:${account.id}`, account);
  }
  for (const [key, watcher] of qqWatchers) {
    if (!desired.has(key)) {
      watcher.controller.abort();
      qqWatchers.delete(key);
    }
  }
  for (const [key, account] of desired) {
    if (qqWatchers.has(key)) continue;
    const watcher = { controller: new AbortController(), ready: false };
    qqWatchers.set(key, watcher);
    runQqWatcher(account, watcher)
      .catch((error) => console.error(`QQ watcher failed for ${account.email}:`, error))
      .finally(() => {
        if (qqWatchers.get(key) === watcher) qqWatchers.delete(key);
      });
  }
}

export function autoSyncStatusSummary(userId) {
  const runtime = runtimeFor(userId);
  const accounts = repository.syncAccounts().filter((account) => account.userId === userId);
  const idleConnections = [...qqWatchers.entries()].filter(([key, watcher]) => (
    key.startsWith(`${userId}:`) && watcher.ready
  )).length;
  return {
    workerActive: Boolean(autoSyncTimer),
    running: runtime.running,
    lastCycleAt: runtime.lastCycleAt,
    lastSuccessAt: runtime.lastSuccessAt,
    lastError: runtime.lastError,
    activeAccounts: accounts.length,
    idleConnections,
  };
}

export function runAutoSyncCycle() {
  if (autoSyncCycleJob) return autoSyncCycleJob;
  autoSyncCycleJob = (async () => {
    const accounts = repository.syncAccounts();
    reconcileQqWatchers(accounts);
    const now = Date.now();
    const users = new Set(accounts.map((account) => account.userId));
    for (const userId of users) {
      const runtime = runtimeFor(userId);
      runtime.lastCycleAt = new Date(now).toISOString();
      const settings = autoSyncSettingsSummary(userId);
      const dueAccounts = accounts.filter((account) => (
        account.userId === userId && accountSyncIsDue(account, settings, now)
      ));
      if (!dueAccounts.length) continue;
      runtime.running = true;
      const results = await Promise.allSettled(dueAccounts.map((account) => (
        syncConnectedAccount(userId, repository.account(userId, account.id) ?? account)
      )));
      const failures = results.filter((result) => result.status === "rejected");
      if (failures.length) {
        runtime.lastError = failures[0].reason?.message ?? "自动同步失败";
      } else {
        runtime.lastSuccessAt = new Date().toISOString();
        runtime.lastError = null;
      }
      runtime.running = false;
    }
  })().finally(() => {
    autoSyncCycleJob = null;
  });
  return autoSyncCycleJob;
}

function wakeAutoSyncWorker() {
  if (!config.autoSyncWorkerEnabled || config.port === 0) return;
  setTimeout(() => runAutoSyncCycle().catch((error) => console.error("Automatic mail sync failed:", error)), 0);
}

function startAutoSyncWorker() {
  if (!config.autoSyncWorkerEnabled || config.port === 0 || autoSyncTimer) return;
  autoSyncTimer = setInterval(wakeAutoSyncWorker, config.autoSyncTickMs);
  autoSyncTimer.unref?.();
  wakeAutoSyncWorker();
}

function stopAutoSyncWorker() {
  if (autoSyncTimer) clearInterval(autoSyncTimer);
  autoSyncTimer = null;
  for (const watcher of qqWatchers.values()) watcher.controller.abort();
  qqWatchers.clear();
}

async function route(req, res) {
  const origin = req.headers.origin;
  if (req.method === "OPTIONS") return send(res, 204, null, origin);

  const url = new URL(req.url, config.publicApiUrl);
  const path = url.pathname;

  if (req.method === "GET" && path === "/health") {
    return send(res, 200, {
      ok: true,
      service: "heliu-api",
      mode: config.authMode,
      time: new Date().toISOString(),
    }, origin);
  }

  if (req.method === "POST" && path === "/api/v1/auth/register") {
    if (config.authMode !== "local") return send(res, 400, { error: "当前部署不使用本地账号登录" }, origin);
    const payload = await bodyJson(req);
    const email = normalizeEmail(payload.email);
    const name = String(payload.name ?? "").trim();
    const password = String(payload.password ?? "");
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return send(res, 400, { error: "请输入有效的登录邮箱" }, origin);
    if (name.length < 1 || name.length > 40) return send(res, 400, { error: "昵称长度应为 1–40 个字符" }, origin);
    if (password.length < 8 || password.length > 256) return send(res, 400, { error: "密码至少需要 8 个字符" }, origin);
    if (repository.userByEmail(email)) return send(res, 409, { error: "这个登录邮箱已经注册" }, origin);
    const user = repository.createUser({
      id: randomId("user"),
      email,
      name,
      passwordHash: hashPassword(password),
    });
    const token = issueSession(user.id);
    return send(res, 201, { user }, origin, { "set-cookie": sessionCookie(token) });
  }

  if (req.method === "POST" && path === "/api/v1/auth/login") {
    if (config.authMode !== "local") return send(res, 400, { error: "当前部署不使用本地账号登录" }, origin);
    const payload = await bodyJson(req);
    const email = normalizeEmail(payload.email);
    const user = repository.userByEmail(email, { includePassword: true });
    if (!user || !verifyPassword(String(payload.password ?? ""), user.passwordHash)) {
      return send(res, 401, { error: "登录邮箱或密码不正确" }, origin);
    }
    const token = issueSession(user.id);
    const safeUser = Object.fromEntries(
      Object.entries(user).filter(([key]) => key !== "passwordHash"),
    );
    return send(res, 200, { user: safeUser }, origin, { "set-cookie": sessionCookie(token) });
  }

  if (req.method === "POST" && path === "/api/v1/auth/logout") {
    const token = parseCookies(req)[sessionCookieName];
    if (token) repository.deleteSession(hashSessionToken(token));
    return send(res, 200, { ok: true }, origin, { "set-cookie": sessionCookie("", { clear: true }) });
  }

  if (req.method === "GET" && path === "/api/v1/auth/session") {
    const user = requireUser(req);
    return send(res, 200, { user }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/bootstrap") {
    const user = requireUser(req);
    return send(res, 200, bootstrap(user), origin);
  }

  if (req.method === "GET" && path === "/api/v1/accounts") {
    const user = requireUser(req);
    return send(res, 200, { accounts: repository.accounts(user.id) }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/mail-state") {
    const user = requireUser(req);
    return send(res, 200, { revision: repository.mailRevision(user.id) }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/settings/oauth") {
    requireAdmin(req);
    return send(res, 200, {
      providers: {
        google: oauthSummary("google"),
        microsoft: oauthSummary("microsoft"),
      },
    }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/settings/features") {
    const user = requireUser(req);
    return send(res, 200, { features: featureSummary(user.id) }, origin);
  }

  if (req.method === "PATCH" && path === "/api/v1/settings/features") {
    const user = requireUser(req);
    const payload = await bodyJson(req);
    if (typeof payload.assignment !== "boolean") {
      return send(res, 400, { error: "邮件分配开关格式不正确" }, origin);
    }
    const features = { assignment: payload.assignment };
    repository.setSettingCipher(featureSettingKey(user.id), encryptJson(features));
    return send(res, 200, { features }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/settings/sync") {
    const user = requireUser(req);
    return send(res, 200, {
      settings: autoSyncSettingsSummary(user.id),
      status: autoSyncStatusSummary(user.id),
      intervals: allowedAutoSyncIntervals,
    }, origin);
  }

  if (req.method === "PATCH" && path === "/api/v1/settings/sync") {
    const user = requireUser(req);
    const payload = await bodyJson(req);
    if (typeof payload.enabled !== "boolean") {
      return send(res, 400, { error: "自动同步开关格式不正确" }, origin);
    }
    if (!allowedAutoSyncIntervals.includes(Number(payload.intervalMinutes))) {
      return send(res, 400, { error: "请选择有效的自动同步间隔" }, origin);
    }
    const settings = normalizeAutoSyncSettings(payload);
    repository.setSettingCipher(autoSyncSettingKey(user.id), encryptJson(settings));
    wakeAutoSyncWorker();
    return send(res, 200, {
      settings,
      status: autoSyncStatusSummary(user.id),
      intervals: allowedAutoSyncIntervals,
    }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/settings/ai") {
    const user = requireUser(req);
    return send(res, 200, {
      settings: publicAiSettings(aiSettingsForUser(user.id)),
      languages: aiTranslationLanguages,
    }, origin);
  }

  if (req.method === "PATCH" && path === "/api/v1/settings/ai") {
    const user = requireUser(req);
    const payload = await bodyJson(req);
    const settings = saveAiSettingsForUser(
      user.id,
      saveAiProvider(aiSettingsForUser(user.id), payload),
    );
    return send(res, 200, {
      settings: publicAiSettings(settings),
      languages: aiTranslationLanguages,
    }, origin);
  }

  const aiSettingsMatch = path.match(/^\/api\/v1\/settings\/ai\/(deepseek|minimax|openai)$/);
  if (req.method === "DELETE" && aiSettingsMatch) {
    const user = requireUser(req);
    const settings = removeAiProvider(aiSettingsForUser(user.id), aiSettingsMatch[1]);
    if (Object.keys(settings.providers).length) {
      saveAiSettingsForUser(user.id, settings);
    } else {
      repository.deleteSetting(aiSettingKey(user.id));
    }
    return send(res, 200, {
      settings: publicAiSettings(settings),
      languages: aiTranslationLanguages,
    }, origin);
  }

  const oauthSettingsMatch = path.match(/^\/api\/v1\/settings\/oauth\/(google|microsoft)$/);
  if (req.method === "PATCH" && oauthSettingsMatch) {
    requireAdmin(req);
    const provider = oauthSettingsMatch[1];
    const payload = await bodyJson(req);
    const target = oauthRuntimeConfig(provider);
    const clientId = typeof payload.clientId === "string" ? payload.clientId.trim() : "";
    const suppliedSecret = typeof payload.clientSecret === "string" ? payload.clientSecret.trim() : "";
    const clientSecret = suppliedSecret || target.clientSecret;
    if (!clientId) return send(res, 400, { error: "Client ID 不能为空" }, origin);
    if (!clientSecret) return send(res, 400, { error: "首次配置时 Client Secret 不能为空" }, origin);
    if (clientId.length > 512 || clientSecret.length > 1024) {
      return send(res, 400, { error: "OAuth 配置内容过长" }, origin);
    }
    const saved = { clientId, clientSecret };
    if (provider === "microsoft") {
      const tenant = typeof payload.tenant === "string" ? payload.tenant.trim() : target.tenant;
      if (tenant?.length > 256) return send(res, 400, { error: "Microsoft Tenant 内容过长" }, origin);
      saved.tenant = tenant || "common";
    }
    repository.setSettingCipher(oauthSettingKeys[provider], encryptJson(saved));
    Object.assign(target, saved);
    return send(res, 200, { provider: oauthSummary(provider) }, origin);
  }

  const accountMatch = path.match(/^\/api\/v1\/accounts\/([^/]+)$/);
  if (req.method === "PATCH" && accountMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(accountMatch[1]);
    if (!repository.account(user.id, id)) return send(res, 404, { error: "邮箱账号不存在" }, origin);
    const payload = await bodyJson(req);
    if (typeof payload.remark !== "string") return send(res, 400, { error: "邮箱备注格式不正确" }, origin);
    const remark = payload.remark.trim();
    if (remark.length > 40) return send(res, 400, { error: "邮箱备注不能超过 40 个字符" }, origin);
    return send(res, 200, { account: repository.updateAccountRemark(user.id, id, remark) }, origin);
  }

  if (req.method === "GET" && path === "/api/v1/messages") {
    const user = requireUser(req);
    const requestedLimit = Math.min(Math.max(Number(url.searchParams.get("limit")) || 60, 1), 100);
    const messagePage = repository.messages(user.id, {
      accountId: url.searchParams.get("account") || undefined,
      filter: url.searchParams.get("filter") || undefined,
      query: url.searchParams.get("q") || undefined,
      limit: requestedLimit + 1,
      offset: url.searchParams.get("offset") || 0,
    });
    return send(res, 200, {
      messages: messagePage.slice(0, requestedLimit),
      hasMore: messagePage.length > requestedLimit,
    }, origin);
  }

  const attachmentMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/attachments\/([^/]+)$/);
  if (req.method === "GET" && attachmentMatch) {
    const user = requireUser(req);
    const messageId = decodeURIComponent(attachmentMatch[1]);
    const attachmentId = decodeURIComponent(attachmentMatch[2]);
    const attachment = repository.attachment(user.id, messageId, attachmentId);
    if (!attachment) return send(res, 404, { error: "附件不存在" }, origin);
    return sendAttachment(res, attachment, origin, {
      download: url.searchParams.get("download") === "1",
    });
  }

  const aiMessageMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/ai$/);
  if (req.method === "POST" && aiMessageMatch) {
    const user = requireUser(req);
    const message = repository.message(user.id, decodeURIComponent(aiMessageMatch[1]));
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    const payload = await bodyJson(req);
    const result = await runAiTask({
      settings: aiSettingsForUser(user.id),
      message,
      action: payload.action,
      targetLanguage: payload.targetLanguage,
    });
    return send(res, 200, { result }, origin);
  }

  const messageMatch = path.match(/^\/api\/v1\/messages\/([^/]+)$/);
  if (req.method === "GET" && messageMatch) {
    const user = requireUser(req);
    const message = repository.message(user.id, decodeURIComponent(messageMatch[1]));
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    return send(res, 200, { message }, origin);
  }

  const actionMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/actions$/);
  if (req.method === "POST" && actionMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(actionMatch[1]);
    const message = repository.message(user.id, id);
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    const payload = await bodyJson(req);
    const account = repository.account(user.id, message.accountId);
    if (payload.action === "archive" && account?.credentialCipher) {
      try {
        await providerFor(account.provider).action(account, message.providerId, "archive", true);
      } catch (error) {
        throw Object.assign(new Error(`无法从实际邮箱删除邮件：${error.message}`), { status: 502 });
      }
    }
    const changes = {};
    if (payload.action === "archive") changes.isArchived = true;
    if (payload.action === "read") changes.isRead = Boolean(payload.value);
    if (payload.action === "star") changes.isStarred = Boolean(payload.value);
    if (payload.action === "snooze") changes.isSnoozed = Boolean(payload.value ?? true);
    const updated = repository.patchMessage(user.id, id, changes);
    repository.addActivity(user.id, {
      id: randomId("activity"),
      messageId: id,
      actorName: user.name,
      action: payload.action,
      createdAt: new Date().toISOString(),
    });
    if (account?.credentialCipher && ["read", "star"].includes(payload.action)) {
      providerFor(account.provider)
        .action(account, message.providerId, payload.action, payload.value)
        .catch((error) => console.error("provider action", error.message));
    }
    return send(res, 200, {
      message: updated,
      remoteDeleted: payload.action === "archive" && Boolean(account?.credentialCipher),
    }, origin);
  }

  const assignMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/assignment$/);
  if (req.method === "POST" && assignMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(assignMatch[1]);
    const payload = await bodyJson(req);
    const message = repository.patchMessage(user.id, id, { ownerId: payload.ownerId || null });
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    repository.addActivity(user.id, {
      id: randomId("activity"),
      messageId: id,
      actorName: user.name,
      action: payload.ownerId ? "assigned" : "unassigned",
      createdAt: new Date().toISOString(),
    });
    return send(res, 200, { message }, origin);
  }

  const noteMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/notes$/);
  if (req.method === "POST" && noteMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(noteMatch[1]);
    if (!repository.message(user.id, id)) return send(res, 404, { error: "邮件不存在" }, origin);
    const payload = await bodyJson(req);
    if (!payload.body?.trim()) return send(res, 400, { error: "备注不能为空" }, origin);
    const note = {
      id: randomId("note"),
      messageId: id,
      authorName: user.name,
      body: payload.body.trim(),
      createdAt: new Date().toISOString(),
    };
    repository.addNote(user.id, note);
    repository.addActivity(user.id, {
      id: randomId("activity"),
      messageId: id,
      actorName: user.name,
      action: "noted",
      createdAt: note.createdAt,
    });
    return send(res, 201, { note, message: repository.message(user.id, id) }, origin);
  }

  const replyMatch = path.match(/^\/api\/v1\/messages\/([^/]+)\/reply$/);
  if (req.method === "POST" && replyMatch) {
    const user = requireUser(req);
    const id = decodeURIComponent(replyMatch[1]);
    const message = repository.message(user.id, id);
    if (!message) return send(res, 404, { error: "邮件不存在" }, origin);
    const payload = await bodyJson(req);
    if (!payload.body?.trim()) return send(res, 400, { error: "回复内容不能为空" }, origin);
    const account = repository.account(user.id, message.accountId);
    if (!account?.credentialCipher) return send(res, 409, { error: "该邮箱尚未完成凭据配置" }, origin);
    await providerFor(account.provider).send(account, {
      to: [message.senderEmail],
      subject: message.subject.startsWith("Re:") ? message.subject : `Re: ${message.subject}`,
      body: payload.body.trim(),
      threadId: message.threadId,
    });
    return send(res, 202, { queued: true }, origin);
  }

  if (req.method === "POST" && path === "/api/v1/messages/send") {
    const user = requireUser(req);
    const payload = await bodyJson(req);
    const account = repository.account(user.id, payload.accountId);
    if (!account) return send(res, 404, { error: "发件账号不存在" }, origin);
    if (!payload.to?.length || !payload.subject || !payload.body) {
      return send(res, 400, { error: "收件人、主题和正文均不能为空" }, origin);
    }
    if (!account.credentialCipher) return send(res, 409, { error: "该邮箱尚未完成凭据配置" }, origin);
    await providerFor(account.provider).send(account, payload);
    return send(res, 202, { queued: true }, origin);
  }

  if (req.method === "POST" && path === "/api/v1/accounts/qq") {
    const user = requireUser(req);
    const payload = await bodyJson(req);
    const account = {
      ...providerFor("qq").connect(payload),
      remark: typeof payload.remark === "string" ? payload.remark.trim().slice(0, 40) : "",
    };
    const saved = repository.upsertAccount(user.id, account);
    try {
      const result = await syncConnectedAccount(user.id, saved);
      const publicAccount = repository.accounts(user.id).find((item) => item.id === saved.id);
      return send(res, 201, { account: publicAccount, imported: result.imported }, origin);
    } catch (error) {
      return send(res, 400, { error: `QQ 邮箱连接或同步失败：${error.message}` }, origin);
    }
  }

  const syncMatch = path.match(/^\/api\/v1\/accounts\/([^/]+)\/sync$/);
  if (req.method === "POST" && syncMatch) {
    const user = requireUser(req);
    const account = repository.account(user.id, decodeURIComponent(syncMatch[1]));
    if (!account) return send(res, 404, { error: "账号不存在" }, origin);
    if (!account.credentialCipher) return send(res, 409, { error: "该邮箱尚未完成凭据配置" }, origin);
    try {
      const result = await syncConnectedAccount(user.id, account);
      return send(res, 200, result, origin);
    } catch (error) {
      return send(res, 502, { error: `邮箱同步失败：${error.message}` }, origin);
    }
  }

  const oauthStart = path.match(/^\/api\/v1\/oauth\/(google|microsoft)\/start$/);
  if (req.method === "GET" && oauthStart) {
    const user = requireUser(req);
    const providerId = oauthStart[1] === "google" ? "gmail" : "microsoft";
    if (!providerConfigured(providerId)) return send(res, 503, { error: `${providerId} OAuth 尚未配置` }, origin);
    const state = randomState();
    const returnTo = safeReturnTo(url.searchParams.get("returnTo") || config.webOrigin);
    repository.saveOAuthState(state, providerId, returnTo, user.id);
    return redirect(res, providerFor(providerId).authorizationUrl(state), origin);
  }

  const oauthCallback = path.match(/^\/api\/v1\/oauth\/(google|microsoft)\/callback$/);
  if (req.method === "GET" && oauthCallback) {
    const providerId = oauthCallback[1] === "google" ? "gmail" : "microsoft";
    const stateRecord = repository.consumeOAuthState(url.searchParams.get("state"), providerId);
    if (!stateRecord) return send(res, 400, { error: "OAuth state 已失效，请重试" }, origin);
    if (url.searchParams.get("error")) return redirect(res, `${stateRecord.return_to}?connect=cancelled`, origin);
    const account = await providerFor(providerId).connect(url.searchParams.get("code"));
    const saved = repository.upsertAccount(stateRecord.user_id, account);
    try {
      await syncConnectedAccount(stateRecord.user_id, repository.account(stateRecord.user_id, saved.id));
    } catch (error) {
      console.error("initial sync", error.message);
    }
    return redirect(res, `${stateRecord.return_to}?connect=success`, origin);
  }

  return send(res, 404, { error: "Not found" }, origin);
}

const server = http.createServer(async (req, res) => {
  try {
    await route(req, res);
  } catch (error) {
    const status = error.status ?? 500;
    if (status >= 500) console.error(error);
    send(res, status, { error: error.message ?? "服务器错误" }, req.headers.origin);
  }
});

server.listen(config.port, config.host, () => {
  console.log(`合流 API running at http://${config.host}:${config.port}`);
  console.log(`Auth mode: ${config.authMode}`);
  if (config.tokenEncryptionKey === "development-only-key-change-me") {
    console.warn("TOKEN_ENCRYPTION_KEY is using the development default");
  }
  startAutoSyncWorker();
});

server.on("close", stopAutoSyncWorker);

export { server };
