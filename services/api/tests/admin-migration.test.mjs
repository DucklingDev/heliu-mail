import assert from "node:assert/strict";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";

const databasePath = path.join(os.tmpdir(), `heliu-admin-migration-${process.pid}-${Date.now()}.db`);
const legacy = new DatabaseSync(databasePath);
legacy.exec(`
  CREATE TABLE users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);
legacy.prepare(`
  INSERT INTO users (id, email, name, password_hash, created_at, updated_at)
  VALUES (?, ?, ?, ?, ?, ?)
`).run(
  "legacy_owner",
  "legacy@example.com",
  "原有账号",
  "legacy-password-hash",
  "2026-01-01T00:00:00.000Z",
  "2026-01-01T00:00:00.000Z",
);
legacy.close();

process.env.DATABASE_PATH = databasePath;
process.env.TOKEN_ENCRYPTION_KEY = "test-only-encryption-key-with-more-than-32-characters";

const { db, repository } = await import("../src/db.mjs");

test("existing installations promote their earliest user to administrator", (context) => {
  context.after(() => db.close());

  const owner = repository.userByEmail("legacy@example.com");
  assert.equal(owner.role, "admin");

  const laterUser = repository.createUser({
    id: "later_user",
    email: "later@example.com",
    name: "后续账号",
    passwordHash: "unused-in-this-test",
  });
  assert.equal(laterUser.role, "user");
});
