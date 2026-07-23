import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";

process.env.DATABASE_PATH = path.join(os.tmpdir(), `heliu-test-${process.pid}-${Date.now()}.db`);
process.env.TOKEN_ENCRYPTION_KEY = "test-only-encryption-key-with-more-than-32-characters";

const { repository } = await import("../src/db.mjs");
const { decryptJson, encryptJson } = await import("../src/crypto.mjs");
const { hashPassword, verifyPassword } = await import("../src/auth.mjs");

const userA = repository.createUser({
  id: "user_a",
  email: "a@example.com",
  name: "用户 A",
  passwordHash: hashPassword("password-a"),
});
const userB = repository.createUser({
  id: "user_b",
  email: "b@example.com",
  name: "用户 B",
  passwordHash: hashPassword("password-b"),
});

test("the first registered user is the administrator", () => {
  assert.equal(userA.role, "admin");
  assert.equal(userB.role, "user");
  assert.equal(repository.userByEmail("a@example.com").role, "admin");
});

test("passwords are hashed and verified", () => {
  const record = repository.userByEmail("A@EXAMPLE.COM", { includePassword: true });
  assert.ok(record.passwordHash.startsWith("scrypt$"));
  assert.equal(verifyPassword("password-a", record.passwordHash), true);
  assert.equal(verifyPassword("wrong-password", record.passwordHash), false);
});

test("mailboxes and messages are isolated by login user", () => {
  const sharedMailbox = {
    provider: "gmail",
    email: "shared@gmail.com",
    displayName: "Gmail",
    remark: "工作",
    status: "connected",
    color: "teal",
    unreadCount: 0,
  };
  const accountA = repository.upsertAccount(userA.id, { ...sharedMailbox, id: "acct_a" });
  const accountB = repository.upsertAccount(userB.id, { ...sharedMailbox, id: "acct_b", remark: "私人" });

  assert.equal(repository.accounts(userA.id).length, 1);
  assert.equal(repository.accounts(userB.id).length, 1);
  assert.notEqual(accountA.id, accountB.id);

  repository.upsertMessage(userA.id, {
    id: "message_a",
    accountId: accountA.id,
    providerId: "provider-message-a",
    senderName: "测试发件人",
    senderEmail: "sender@example.com",
    recipients: ["shared@gmail.com"],
    subject: "只属于用户 A",
    preview: "隔离测试",
    bodyText: "这封邮件不能被用户 B 读取。",
    receivedAt: new Date().toISOString(),
    attachments: [{
      filename: "永久保存.png",
      mimeType: "image/png",
      disposition: "attachment",
      contentId: null,
      content: Buffer.from("local-image-copy"),
    }],
    labels: [],
  });

  assert.equal(repository.messages(userA.id).length, 1);
  assert.equal(repository.messages(userB.id).length, 0);
  assert.equal(repository.message(userB.id, "message_a"), null);
  const detail = repository.message(userA.id, "message_a");
  assert.equal(detail.attachments.length, 1);
  assert.equal(detail.attachments[0].filename, "永久保存.png");
  const attachment = repository.attachment(userA.id, "message_a", detail.attachments[0].id);
  assert.equal(attachment.content.toString("utf8"), "local-image-copy");
  assert.equal(repository.attachment(userB.id, "message_a", detail.attachments[0].id), null);
});

test("account remarks persist inside the owning login account", () => {
  const account = repository.accounts(userA.id)[0];
  const updated = repository.updateAccountRemark(userA.id, account.id, "主工作邮箱");
  assert.equal(updated.remark, "主工作邮箱");
  assert.equal(repository.updateAccountRemark(userB.id, account.id, "越权修改"), null);
  assert.equal(repository.accounts(userA.id)[0].remark, "主工作邮箱");
});

test("local archive keeps the complete stored message while hiding it from the inbox", () => {
  const archived = repository.patchMessage(userA.id, "message_a", { isArchived: true });
  assert.equal(archived.isArchived, true);
  assert.match(archived.bodyText, /不能被用户 B 读取/);
  assert.equal(archived.attachments.length, 1);
  assert.equal(
    repository.attachment(userA.id, "message_a", archived.attachments[0].id).content.toString("utf8"),
    "local-image-copy",
  );
  assert.equal(repository.messages(userA.id).length, 0);
  assert.equal(repository.messages(userA.id, { filter: "archived" }).length, 1);
  assert.equal(repository.messages(userB.id, { filter: "archived" }).length, 0);
});

test("archive search filters the complete local archive before pagination", () => {
  const account = repository.accounts(userA.id)[0];
  for (let index = 0; index < 4; index += 1) {
    const id = `archive_search_${index}`;
    repository.upsertMessage(userA.id, {
      id,
      accountId: account.id,
      providerId: id,
      senderName: "Archive sender",
      senderEmail: "archive@example.com",
      recipients: [account.email],
      subject: index === 3 ? "archive needle" : `ordinary archive ${index}`,
      preview: "archive pagination test",
      bodyText: "stored local archive body",
      receivedAt: `2026-07-${20 + index}T08:00:00.000Z`,
      labels: [],
    });
    repository.patchMessage(userA.id, id, { isArchived: true });
  }

  const results = repository.messages(userA.id, {
    filter: "archived",
    query: "archive needle",
    limit: 1,
    offset: 0,
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].id, "archive_search_3");
});

test("credential and application settings encryption round-trip without plaintext", () => {
  const source = { refreshToken: "secret-token", email: "test@example.com" };
  const cipher = encryptJson(source);
  assert.doesNotMatch(cipher, /secret-token/);
  assert.deepEqual(decryptJson(cipher), source);

  const key = "test.oauth.google";
  repository.setSettingCipher(key, cipher);
  const stored = repository.settingCipher(key);
  assert.ok(stored);
  assert.doesNotMatch(stored, /secret-token/);
  assert.deepEqual(decryptJson(stored), source);
  repository.deleteSetting(key);
});
