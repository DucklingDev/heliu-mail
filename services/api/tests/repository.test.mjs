import assert from "node:assert/strict";
import test from "node:test";
import { repository } from "../src/db.mjs";
import { decryptJson, encryptJson } from "../src/crypto.mjs";

test("demo repository exposes accounts and messages", () => {
  assert.ok(repository.accounts().length >= 3);
  assert.ok(repository.messages().length >= 7);
  assert.equal(repository.message("msg_q3")?.subject, "Q3 产品路线评审");
});

test("credential encryption round-trips without plaintext", () => {
  const source = { refreshToken: "secret-token", email: "test@example.com" };
  const cipher = encryptJson(source);
  assert.doesNotMatch(cipher, /secret-token/);
  assert.deepEqual(decryptJson(cipher), source);
});
