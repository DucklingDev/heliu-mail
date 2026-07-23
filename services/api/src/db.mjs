import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.mjs";

fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
export const db = new DatabaseSync(config.databasePath);
db.exec("PRAGMA journal_mode=WAL");
db.exec("PRAGMA foreign_keys=ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    email TEXT NOT NULL COLLATE NOCASE UNIQUE,
    name TEXT NOT NULL,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS sessions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    token_hash TEXT NOT NULL UNIQUE,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS sessions_token_idx ON sessions(token_hash);
  CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions(user_id);
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'legacy_demo',
    provider TEXT NOT NULL,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    remark TEXT NOT NULL DEFAULT '',
    status TEXT NOT NULL DEFAULT 'connected',
    color TEXT NOT NULL DEFAULT 'teal',
    unread_count INTEGER NOT NULL DEFAULT 0,
    sync_cursor TEXT,
    credential_cipher TEXT,
    last_synced_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
    provider_id TEXT NOT NULL,
    thread_id TEXT,
    sender_name TEXT NOT NULL,
    sender_email TEXT NOT NULL,
    recipients_json TEXT NOT NULL DEFAULT '[]',
    subject TEXT NOT NULL,
    preview TEXT NOT NULL DEFAULT '',
    body_html TEXT,
    body_text TEXT NOT NULL DEFAULT '',
    received_at TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    is_starred INTEGER NOT NULL DEFAULT 0,
    is_archived INTEGER NOT NULL DEFAULT 0,
    is_snoozed INTEGER NOT NULL DEFAULT 0,
    has_attachments INTEGER NOT NULL DEFAULT 0,
    labels_json TEXT NOT NULL DEFAULT '[]',
    owner_id TEXT,
    synced_at TEXT NOT NULL,
    UNIQUE(account_id, provider_id)
  );
  CREATE INDEX IF NOT EXISTS messages_received_idx ON messages(received_at DESC);
  CREATE INDEX IF NOT EXISTS messages_account_idx ON messages(account_id, received_at DESC);
  CREATE INDEX IF NOT EXISTS messages_archive_idx ON messages(is_archived, received_at DESC);
  CREATE TABLE IF NOT EXISTS attachments (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    filename TEXT NOT NULL,
    mime_type TEXT NOT NULL DEFAULT 'application/octet-stream',
    disposition TEXT NOT NULL DEFAULT 'attachment',
    content_id TEXT,
    size INTEGER NOT NULL DEFAULT 0,
    content BLOB NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE INDEX IF NOT EXISTS attachments_message_idx ON attachments(message_id, created_at);
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
    user_id TEXT NOT NULL DEFAULT 'legacy_demo',
    provider TEXT NOT NULL,
    return_to TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS activity (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    actor_name TEXT NOT NULL,
    action TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value_cipher TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

function hasColumn(table, column) {
  return db.prepare(`PRAGMA table_info(${table})`).all().some((item) => item.name === column);
}

// Existing installations used global demo rows. Keep those rows recoverable, but
// move them behind an owner that no local login can access.
if (!hasColumn("accounts", "user_id")) {
  db.exec("ALTER TABLE accounts ADD COLUMN user_id TEXT NOT NULL DEFAULT 'legacy_demo'");
}
if (!hasColumn("users", "role")) {
  db.exec("ALTER TABLE users ADD COLUMN role TEXT NOT NULL DEFAULT 'user'");
}
if (!hasColumn("accounts", "remark")) {
  db.exec("ALTER TABLE accounts ADD COLUMN remark TEXT NOT NULL DEFAULT ''");
}
if (!hasColumn("oauth_states", "user_id")) {
  db.exec("ALTER TABLE oauth_states ADD COLUMN user_id TEXT NOT NULL DEFAULT 'legacy_demo'");
}

db.exec("DROP INDEX IF EXISTS accounts_provider_email_idx");
db.exec("CREATE UNIQUE INDEX IF NOT EXISTS accounts_user_provider_email_idx ON accounts(user_id, provider, email)");
db.exec("CREATE INDEX IF NOT EXISTS accounts_user_idx ON accounts(user_id, created_at)");
db.exec(`
  UPDATE users
  SET role = 'admin'
  WHERE id = (
    SELECT id FROM users ORDER BY created_at ASC, id ASC LIMIT 1
  )
  AND NOT EXISTS (SELECT 1 FROM users WHERE role = 'admin')
`);
db.prepare("DELETE FROM sessions WHERE expires_at <= ?").run(new Date().toISOString());

function parseUser(row) {
  if (!row) return null;
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    role: row.role === "admin" ? "admin" : "user",
    createdAt: row.created_at,
  };
}

function parseAccount(row) {
  return {
    id: row.id,
    provider: row.provider,
    email: row.email,
    displayName: row.display_name,
    remark: row.remark ?? "",
    status: row.status,
    color: row.color,
    unreadCount: row.unread_count,
    lastSyncedAt: row.last_synced_at,
  };
}

function parseInternalAccount(row) {
  if (!row) return null;
  return {
    ...parseAccount(row),
    userId: row.user_id,
    credentialCipher: row.credential_cipher,
    syncCursor: row.sync_cursor,
    updatedAt: row.updated_at,
  };
}

function parseMessage(row) {
  return {
    id: row.id,
    accountId: row.account_id,
    providerId: row.provider_id,
    threadId: row.thread_id,
    senderName: row.sender_name,
    senderEmail: row.sender_email,
    recipients: JSON.parse(row.recipients_json || "[]"),
    subject: row.subject,
    preview: row.preview,
    bodyHtml: row.body_html,
    bodyText: row.body_text,
    receivedAt: row.received_at,
    isRead: Boolean(row.is_read),
    isStarred: Boolean(row.is_starred),
    isArchived: Boolean(row.is_archived),
    isSnoozed: Boolean(row.is_snoozed),
    hasAttachments: Boolean(row.has_attachments),
    labels: JSON.parse(row.labels_json || "[]"),
    ownerId: row.owner_id,
  };
}

function parseAttachment(row) {
  if (!row) return null;
  return {
    id: row.id,
    messageId: row.message_id,
    filename: row.filename,
    mimeType: row.mime_type,
    disposition: row.disposition,
    contentId: row.content_id,
    size: row.size,
  };
}

function localAttachmentId(messageId, attachment, index) {
  const content = Buffer.from(attachment.content ?? []);
  const digest = crypto.createHash("sha1")
    .update(messageId)
    .update(":")
    .update(String(index))
    .update(":")
    .update(attachment.filename ?? "")
    .update(":")
    .update(attachment.contentId ?? "")
    .update(content)
    .digest("hex")
    .slice(0, 20);
  return `att_${digest}`;
}

function accountOwnedBy(userId, accountId) {
  return Boolean(db.prepare("SELECT 1 FROM accounts WHERE id = ? AND user_id = ?").get(accountId, userId));
}

export const repository = {
  settingCipher(key) {
    return db.prepare("SELECT value_cipher FROM app_settings WHERE key = ?").get(key)?.value_cipher ?? null;
  },
  setSettingCipher(key, valueCipher) {
    const updatedAt = new Date().toISOString();
    db.prepare(`
      INSERT INTO app_settings (key, value_cipher, updated_at)
      VALUES (?, ?, ?)
      ON CONFLICT(key) DO UPDATE SET value_cipher = excluded.value_cipher, updated_at = excluded.updated_at
    `).run(key, valueCipher, updatedAt);
    return { key, updatedAt };
  },
  deleteSetting(key) {
    db.prepare("DELETE FROM app_settings WHERE key = ?").run(key);
  },
  createUser(user) {
    const now = new Date().toISOString();
    const role = db.prepare("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").get() ? "user" : "admin";
    db.prepare("INSERT INTO users (id, email, name, password_hash, role, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(user.id, user.email, user.name, user.passwordHash, role, now, now);
    return this.userById(user.id);
  },
  userById(id) {
    return parseUser(db.prepare("SELECT * FROM users WHERE id = ?").get(id));
  },
  userByEmail(email, { includePassword = false } = {}) {
    const row = db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").get(email);
    if (!row) return null;
    return includePassword ? { ...parseUser(row), passwordHash: row.password_hash } : parseUser(row);
  },
  createSession(session) {
    const now = new Date().toISOString();
    db.prepare("INSERT INTO sessions (id, user_id, token_hash, expires_at, created_at, last_seen_at) VALUES (?, ?, ?, ?, ?, ?)")
      .run(session.id, session.userId, session.tokenHash, session.expiresAt, now, now);
  },
  userForSession(tokenHash) {
    const now = new Date().toISOString();
    const row = db.prepare(`
      SELECT users.*, sessions.id AS session_id
      FROM sessions
      JOIN users ON users.id = sessions.user_id
      WHERE sessions.token_hash = ? AND sessions.expires_at > ?
    `).get(tokenHash, now);
    if (!row) return null;
    db.prepare("UPDATE sessions SET last_seen_at = ? WHERE id = ?").run(now, row.session_id);
    return parseUser(row);
  },
  deleteSession(tokenHash) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
  },
  accounts(userId) {
    return db.prepare("SELECT * FROM accounts WHERE user_id = ? ORDER BY created_at").all(userId).map(parseAccount);
  },
  syncAccounts() {
    return db.prepare(`
      SELECT accounts.*
      FROM accounts
      JOIN users ON users.id = accounts.user_id
      WHERE accounts.credential_cipher IS NOT NULL
      ORDER BY accounts.created_at
    `).all().map(parseInternalAccount);
  },
  account(userId, id) {
    return parseInternalAccount(db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(id, userId));
  },
  updateAccountRemark(userId, id, remark) {
    const now = new Date().toISOString();
    db.prepare("UPDATE accounts SET remark = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(remark, now, id, userId);
    const row = db.prepare("SELECT * FROM accounts WHERE id = ? AND user_id = ?").get(id, userId);
    return row ? parseAccount(row) : null;
  },
  messages(userId, { accountId, filter, query, limit = 50, offset = 0 } = {}) {
    const clauses = [
      "accounts.user_id = ?",
      filter === "archived" ? "messages.is_archived = 1" : "messages.is_archived = 0",
    ];
    const params = [userId];
    if (accountId) {
      clauses.push("messages.account_id = ?");
      params.push(accountId);
    }
    if (filter === "unread") clauses.push("messages.is_read = 0");
    if (filter === "starred") clauses.push("messages.is_starred = 1");
    if (filter === "assigned") clauses.push("messages.owner_id IS NOT NULL");
    if (filter === "snoozed") clauses.push("messages.is_snoozed = 1");
    if (query) {
      clauses.push("(messages.subject LIKE ? OR messages.sender_name LIKE ? OR messages.sender_email LIKE ? OR messages.preview LIKE ? OR messages.body_text LIKE ?)");
      const term = `%${query}%`;
      params.push(term, term, term, term, term);
    }
    params.push(Math.min(Math.max(Number(limit) || 50, 1), 200));
    params.push(Math.max(Number(offset) || 0, 0));
    return db.prepare(`
      SELECT messages.*
      FROM messages
      JOIN accounts ON accounts.id = messages.account_id
      WHERE ${clauses.join(" AND ")}
      ORDER BY messages.received_at DESC
      LIMIT ? OFFSET ?
    `).all(...params).map(parseMessage);
  },
  message(userId, id) {
    const row = db.prepare(`
      SELECT messages.*
      FROM messages
      JOIN accounts ON accounts.id = messages.account_id
      WHERE messages.id = ? AND accounts.user_id = ?
    `).get(id, userId);
    if (!row) return null;
    const notes = db.prepare("SELECT * FROM notes WHERE message_id = ? ORDER BY created_at DESC").all(id).map((note) => ({
      id: note.id,
      messageId: note.message_id,
      authorName: note.author_name,
      body: note.body,
      createdAt: note.created_at,
    }));
    const activity = db.prepare("SELECT * FROM activity WHERE message_id = ? ORDER BY created_at DESC LIMIT 20").all(id).map((item) => ({
      id: item.id,
      actorName: item.actor_name,
      action: item.action,
      createdAt: item.created_at,
    }));
    const attachments = db.prepare(`
      SELECT id, message_id, filename, mime_type, disposition, content_id, size
      FROM attachments
      WHERE message_id = ?
      ORDER BY created_at, id
    `).all(id).map(parseAttachment);
    return { ...parseMessage(row), attachments, notes, activity };
  },
  attachment(userId, messageId, attachmentId) {
    const row = db.prepare(`
      SELECT attachments.*
      FROM attachments
      JOIN messages ON messages.id = attachments.message_id
      JOIN accounts ON accounts.id = messages.account_id
      WHERE attachments.id = ? AND attachments.message_id = ? AND accounts.user_id = ?
    `).get(attachmentId, messageId, userId);
    if (!row) return null;
    return {
      ...parseAttachment(row),
      content: Buffer.from(row.content),
    };
  },
  mailRevision(userId) {
    const row = db.prepare(`
      SELECT COUNT(*) AS message_count, MAX(messages.synced_at) AS latest_sync
      FROM messages
      JOIN accounts ON accounts.id = messages.account_id
      WHERE accounts.user_id = ?
    `).get(userId);
    return `${row?.message_count ?? 0}:${row?.latest_sync ?? ""}`;
  },
  patchMessage(userId, id, changes) {
    const allowed = {
      isRead: "is_read",
      isStarred: "is_starred",
      isArchived: "is_archived",
      isSnoozed: "is_snoozed",
      ownerId: "owner_id",
    };
    const entries = Object.entries(changes).filter(([key]) => key in allowed);
    if (!entries.length) return this.message(userId, id);
    const sets = entries.map(([key]) => `${allowed[key]} = ?`);
    const values = entries.map(([key, value]) => key === "ownerId" ? value : value ? 1 : 0);
    sets.push("synced_at = ?");
    values.push(new Date().toISOString());
    db.prepare(`
      UPDATE messages
      SET ${sets.join(", ")}
      WHERE id = ? AND account_id IN (SELECT id FROM accounts WHERE user_id = ?)
    `).run(...values, id, userId);
    return this.message(userId, id);
  },
  addNote(userId, note) {
    if (!this.message(userId, note.messageId)) return null;
    db.prepare("INSERT INTO notes (id, message_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(note.id, note.messageId, note.authorName, note.body, note.createdAt);
    return note;
  },
  addActivity(userId, activity) {
    if (!this.message(userId, activity.messageId)) return false;
    db.prepare("INSERT INTO activity (id, message_id, actor_name, action, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(activity.id, activity.messageId, activity.actorName, activity.action, activity.createdAt);
    return true;
  },
  saveOAuthState(state, provider, returnTo, userId) {
    db.prepare("INSERT INTO oauth_states (state, user_id, provider, return_to, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(state, userId, provider, returnTo, new Date().toISOString());
  },
  consumeOAuthState(state, provider) {
    const row = db.prepare("SELECT * FROM oauth_states WHERE state = ? AND provider = ?").get(state, provider);
    if (!row) return null;
    db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);
    const age = Date.now() - new Date(row.created_at).valueOf();
    return age <= 10 * 60 * 1000 ? row : null;
  },
  upsertAccount(userId, account) {
    const now = new Date().toISOString();
    db.prepare(`
      INSERT INTO accounts
        (id, user_id, provider, email, display_name, remark, status, color, unread_count, credential_cipher, last_synced_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(user_id, provider, email) DO UPDATE SET
        display_name = excluded.display_name,
        remark = CASE WHEN excluded.remark != '' THEN excluded.remark ELSE accounts.remark END,
        status = excluded.status,
        credential_cipher = excluded.credential_cipher,
        last_synced_at = COALESCE(excluded.last_synced_at, accounts.last_synced_at),
        updated_at = excluded.updated_at
    `).run(
      account.id,
      userId,
      account.provider,
      account.email,
      account.displayName,
      account.remark ?? "",
      account.status ?? "connected",
      account.color ?? "teal",
      account.unreadCount ?? 0,
      account.credentialCipher ?? null,
      account.lastSyncedAt ?? null,
      now,
      now,
    );
    return parseInternalAccount(
      db.prepare("SELECT * FROM accounts WHERE user_id = ? AND provider = ? AND email = ?").get(userId, account.provider, account.email),
    );
  },
  updateAccountSync(userId, id, cursor, status = "connected") {
    const now = new Date().toISOString();
    db.prepare("UPDATE accounts SET sync_cursor = ?, status = ?, last_synced_at = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(cursor ?? null, status, now, now, id, userId);
  },
  updateAccountStatus(userId, id, status) {
    db.prepare("UPDATE accounts SET status = ?, updated_at = ? WHERE id = ? AND user_id = ?")
      .run(status, new Date().toISOString(), id, userId);
  },
  upsertMessage(userId, message) {
    if (!accountOwnedBy(userId, message.accountId)) throw new Error("邮箱账号不属于当前用户");
    const now = new Date().toISOString();
    db.exec("BEGIN IMMEDIATE");
    try {
      db.prepare(`
      INSERT INTO messages
        (id, account_id, provider_id, thread_id, sender_name, sender_email, recipients_json, subject, preview, body_html, body_text,
         received_at, is_read, is_starred, has_attachments, labels_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, provider_id) DO UPDATE SET
        thread_id = excluded.thread_id,
        sender_name = excluded.sender_name,
        sender_email = excluded.sender_email,
        recipients_json = excluded.recipients_json,
        subject = excluded.subject,
        preview = excluded.preview,
        body_html = excluded.body_html,
        body_text = excluded.body_text,
        received_at = excluded.received_at,
        is_read = excluded.is_read,
        is_starred = excluded.is_starred,
        has_attachments = excluded.has_attachments,
        labels_json = excluded.labels_json,
        synced_at = excluded.synced_at
    `).run(
      message.id,
      message.accountId,
      message.providerId,
      message.threadId ?? message.providerId,
      message.senderName ?? message.senderEmail,
      message.senderEmail ?? "unknown",
      JSON.stringify(message.recipients ?? []),
      message.subject || "(无主题)",
      message.preview ?? "",
      message.bodyHtml ?? null,
      message.bodyText ?? "",
      message.receivedAt ?? now,
      message.isRead ? 1 : 0,
      message.isStarred ? 1 : 0,
      Array.isArray(message.attachments) ? (message.attachments.length ? 1 : 0) : (message.hasAttachments ? 1 : 0),
      JSON.stringify(message.labels ?? []),
      now,
      );
      if (Array.isArray(message.attachments)) {
        db.prepare("DELETE FROM attachments WHERE message_id = ?").run(message.id);
        const insert = db.prepare(`
        INSERT INTO attachments
          (id, message_id, filename, mime_type, disposition, content_id, size, content, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
      `);
        message.attachments.forEach((attachment, index) => {
          const content = Buffer.from(attachment.content ?? []);
          insert.run(
            localAttachmentId(message.id, attachment, index),
            message.id,
            attachment.filename || `attachment-${index + 1}`,
            attachment.mimeType || "application/octet-stream",
            attachment.disposition === "inline" ? "inline" : "attachment",
            attachment.contentId || null,
            content.byteLength,
            content,
            now,
          );
        });
      }
      db.exec("COMMIT");
    } catch (error) {
      db.exec("ROLLBACK");
      throw error;
    }
  },
};
