import assert from "node:assert/strict";
import { once } from "node:events";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.API_HOST = "127.0.0.1";
process.env.API_PORT = "0";
process.env.AUTH_MODE = "local";
process.env.WEB_ORIGIN = "http://localhost:3000";
process.env.DATABASE_PATH = path.join(os.tmpdir(), `heliu-auth-api-${process.pid}-${Date.now()}.db`);
process.env.TOKEN_ENCRYPTION_KEY = "test-only-encryption-key-with-more-than-32-characters";

const { server, syncConnectedAccount } = await import("../src/server.mjs");
const { repository } = await import("../src/db.mjs");
if (!server.listening) await once(server, "listening");
const address = server.address();
const baseUrl = `http://127.0.0.1:${address.port}`;

test("local registration creates an isolated empty mailbox workspace", async (context) => {
  context.after(() => new Promise((resolve) => server.close(resolve)));

  const anonymous = await fetch(`${baseUrl}/api/v1/bootstrap`);
  assert.equal(anonymous.status, 401);

  const registration = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({
      name: "测试用户",
      email: "owner@example.com",
      password: "correct-horse-battery-staple",
    }),
  });
  assert.equal(registration.status, 201);
  const cookie = registration.headers.get("set-cookie")?.split(";")[0];
  assert.ok(cookie?.startsWith("heliu_session="));

  const bootstrap = await fetch(`${baseUrl}/api/v1/bootstrap`, {
    headers: { cookie, origin: "http://localhost:3000" },
  });
  assert.equal(bootstrap.status, 200);
  assert.equal(bootstrap.headers.get("access-control-allow-origin"), "http://localhost:3000");
  const payload = await bootstrap.json();
  assert.equal(payload.user.email, "owner@example.com");
  assert.equal(payload.user.role, "admin");
  assert.deepEqual(payload.accounts, []);
  assert.deepEqual(payload.messages, []);
  assert.equal(payload.revision, "0:");

  const defaultSyncSettings = await fetch(`${baseUrl}/api/v1/settings/sync`, {
    headers: { cookie, origin: "http://localhost:3000" },
  });
  assert.equal(defaultSyncSettings.status, 200);
  const defaultSyncPayload = await defaultSyncSettings.json();
  assert.deepEqual(defaultSyncPayload.settings, { enabled: true, intervalMinutes: 2 });
  assert.deepEqual(defaultSyncPayload.intervals, [1, 2, 5, 10, 15, 30]);

  const updatedSyncSettings = await fetch(`${baseUrl}/api/v1/settings/sync`, {
    method: "PATCH",
    headers: {
      cookie,
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({ enabled: true, intervalMinutes: 5 }),
  });
  assert.equal(updatedSyncSettings.status, 200);
  assert.deepEqual((await updatedSyncSettings.json()).settings, { enabled: true, intervalMinutes: 5 });

  const secondRegistration = await fetch(`${baseUrl}/api/v1/auth/register`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({
      name: "普通用户",
      email: "member@example.com",
      password: "another-correct-password",
    }),
  });
  assert.equal(secondRegistration.status, 201);
  const secondPayload = await secondRegistration.json();
  const secondCookie = secondRegistration.headers.get("set-cookie")?.split(";")[0];
  assert.equal(secondPayload.user.role, "user");
  assert.ok(secondCookie?.startsWith("heliu_session="));

  const adminSettings = await fetch(`${baseUrl}/api/v1/settings/oauth`, {
    headers: { cookie, origin: "http://localhost:3000" },
  });
  assert.equal(adminSettings.status, 200);

  const memberSettings = await fetch(`${baseUrl}/api/v1/settings/oauth`, {
    headers: { cookie: secondCookie, origin: "http://localhost:3000" },
  });
  assert.equal(memberSettings.status, 403);

  const memberUpdate = await fetch(`${baseUrl}/api/v1/settings/oauth/google`, {
    method: "PATCH",
    headers: {
      cookie: secondCookie,
      "content-type": "application/json",
      origin: "http://localhost:3000",
    },
    body: JSON.stringify({ clientId: "forbidden", clientSecret: "forbidden" }),
  });
  assert.equal(memberUpdate.status, 403);

  const owner = repository.userByEmail("owner@example.com");
  const account = repository.upsertAccount(owner.id, {
    id: "sync_test_account",
    provider: "qq",
    email: "sync-test@qq.com",
    displayName: "QQ 邮箱",
    remark: "",
    status: "connected",
    color: "red",
    unreadCount: 0,
    credentialCipher: "not-used-by-the-fake-provider",
  });
  const syncResult = await syncConnectedAccount(owner.id, account, {
    async sync() {
      return {
        cursor: "100",
        messages: [{
          id: "sync_test_message",
          accountId: account.id,
          providerId: "100",
          senderName: "同步测试",
          senderEmail: "sender@example.com",
          recipients: ["sync-test@qq.com"],
          subject: "首次同步邮件",
          preview: "同步成功",
          bodyText: "这封邮件用于验证首次同步会写入 SQLite。",
          receivedAt: new Date().toISOString(),
          labels: ["QQ 邮箱"],
        }],
      };
    },
  });
  assert.equal(syncResult.imported, 1);
  assert.equal(repository.messages(owner.id).length, 1);
  assert.equal(repository.account(owner.id, account.id).status, "connected");
  const mailState = await fetch(`${baseUrl}/api/v1/mail-state`, {
    headers: { cookie, origin: "http://localhost:3000" },
  });
  assert.equal(mailState.status, 200);
  assert.match((await mailState.json()).revision, /^1:/);

  const logout = await fetch(`${baseUrl}/api/v1/auth/logout`, {
    method: "POST",
    headers: { cookie, origin: "http://localhost:3000" },
  });
  assert.equal(logout.status, 200);

  const expired = await fetch(`${baseUrl}/api/v1/auth/session`, { headers: { cookie } });
  assert.equal(expired.status, 401);
});
