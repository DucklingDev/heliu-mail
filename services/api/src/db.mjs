import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import { config } from "./config.mjs";
import { demoAccounts, demoMessages, demoNotes } from "./seed.mjs";

fs.mkdirSync(path.dirname(config.databasePath), { recursive: true });
export const db = new DatabaseSync(config.databasePath);
db.exec("PRAGMA journal_mode=WAL");
db.exec("PRAGMA foreign_keys=ON");

db.exec(`
  CREATE TABLE IF NOT EXISTS accounts (
    id TEXT PRIMARY KEY,
    provider TEXT NOT NULL,
    email TEXT NOT NULL,
    display_name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'connected',
    color TEXT NOT NULL DEFAULT 'teal',
    unread_count INTEGER NOT NULL DEFAULT 0,
    sync_cursor TEXT,
    credential_cipher TEXT,
    last_synced_at TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS accounts_provider_email_idx ON accounts(provider, email);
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
  CREATE TABLE IF NOT EXISTS notes (
    id TEXT PRIMARY KEY,
    message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
    author_name TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS oauth_states (
    state TEXT PRIMARY KEY,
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
`);

function seedIfEmpty() {
  const count = db.prepare("SELECT COUNT(*) AS count FROM accounts").get().count;
  if (count > 0) return;
  const now = new Date().toISOString();
  const insertAccount = db.prepare(`INSERT INTO accounts
    (id, provider, email, display_name, status, color, unread_count, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const account of demoAccounts) {
    insertAccount.run(account.id, account.provider, account.email, account.displayName, account.status, account.color, account.unreadCount, now, now);
  }
  const insertMessage = db.prepare(`INSERT INTO messages
    (id, account_id, provider_id, thread_id, sender_name, sender_email, recipients_json, subject, preview, body_text,
     received_at, is_read, is_starred, has_attachments, labels_json, owner_id, synced_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`);
  for (const message of demoMessages) {
    insertMessage.run(
      message.id, message.accountId, message.providerId, message.threadId, message.senderName, message.senderEmail,
      JSON.stringify(message.recipients), message.subject, message.preview, message.bodyText, message.receivedAt,
      message.isRead ? 1 : 0, message.isStarred ? 1 : 0, message.hasAttachments ? 1 : 0,
      JSON.stringify(message.labels), message.ownerId, now,
    );
  }
  const insertNote = db.prepare("INSERT INTO notes (id, message_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)");
  for (const note of demoNotes) insertNote.run(note.id, note.messageId, note.authorName, note.body, note.createdAt);
}

seedIfEmpty();

function parseAccount(row) {
  return {
    id: row.id, provider: row.provider, email: row.email, displayName: row.display_name, status: row.status,
    color: row.color, unreadCount: row.unread_count, lastSyncedAt: row.last_synced_at,
  };
}

function parseMessage(row) {
  return {
    id: row.id, accountId: row.account_id, providerId: row.provider_id, threadId: row.thread_id,
    senderName: row.sender_name, senderEmail: row.sender_email, recipients: JSON.parse(row.recipients_json || "[]"),
    subject: row.subject, preview: row.preview, bodyHtml: row.body_html, bodyText: row.body_text,
    receivedAt: row.received_at, isRead: Boolean(row.is_read), isStarred: Boolean(row.is_starred),
    isArchived: Boolean(row.is_archived), isSnoozed: Boolean(row.is_snoozed), hasAttachments: Boolean(row.has_attachments),
    labels: JSON.parse(row.labels_json || "[]"), ownerId: row.owner_id,
  };
}

export const repository = {
  accounts() {
    return db.prepare("SELECT * FROM accounts ORDER BY created_at").all().map(parseAccount);
  },
  account(id) {
    const row = db.prepare("SELECT * FROM accounts WHERE id = ?").get(id);
    return row ? { ...parseAccount(row), credentialCipher: row.credential_cipher, syncCursor: row.sync_cursor } : null;
  },
  messages({ accountId, filter, query, limit = 50 } = {}) {
    const clauses = ["is_archived = 0"];
    const params = [];
    if (accountId) { clauses.push("account_id = ?"); params.push(accountId); }
    if (filter === "unread") clauses.push("is_read = 0");
    if (filter === "starred") clauses.push("is_starred = 1");
    if (filter === "assigned") clauses.push("owner_id IS NOT NULL");
    if (filter === "snoozed") clauses.push("is_snoozed = 1");
    if (query) {
      clauses.push("(subject LIKE ? OR sender_name LIKE ? OR sender_email LIKE ? OR preview LIKE ? OR body_text LIKE ?)");
      const term = `%${query}%`;
      params.push(term, term, term, term, term);
    }
    params.push(Math.min(Number(limit) || 50, 100));
    return db.prepare(`SELECT * FROM messages WHERE ${clauses.join(" AND ")} ORDER BY received_at DESC LIMIT ?`).all(...params).map(parseMessage);
  },
  message(id) {
    const row = db.prepare("SELECT * FROM messages WHERE id = ?").get(id);
    if (!row) return null;
    const notes = db.prepare("SELECT * FROM notes WHERE message_id = ? ORDER BY created_at DESC").all(id).map((note) => ({
      id: note.id, messageId: note.message_id, authorName: note.author_name, body: note.body, createdAt: note.created_at,
    }));
    const activity = db.prepare("SELECT * FROM activity WHERE message_id = ? ORDER BY created_at DESC LIMIT 20").all(id).map((item) => ({
      id: item.id, actorName: item.actor_name, action: item.action, createdAt: item.created_at,
    }));
    return { ...parseMessage(row), notes, activity };
  },
  patchMessage(id, changes) {
    const allowed = { isRead: "is_read", isStarred: "is_starred", isArchived: "is_archived", isSnoozed: "is_snoozed", ownerId: "owner_id" };
    const entries = Object.entries(changes).filter(([key]) => key in allowed);
    if (!entries.length) return this.message(id);
    const sets = entries.map(([key]) => `${allowed[key]} = ?`);
    const values = entries.map(([key, value]) => key === "ownerId" ? value : value ? 1 : 0);
    db.prepare(`UPDATE messages SET ${sets.join(", ")} WHERE id = ?`).run(...values, id);
    return this.message(id);
  },
  addNote(note) {
    db.prepare("INSERT INTO notes (id, message_id, author_name, body, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(note.id, note.messageId, note.authorName, note.body, note.createdAt);
    return note;
  },
  addActivity(activity) {
    db.prepare("INSERT INTO activity (id, message_id, actor_name, action, created_at) VALUES (?, ?, ?, ?, ?)")
      .run(activity.id, activity.messageId, activity.actorName, activity.action, activity.createdAt);
  },
  saveOAuthState(state, provider, returnTo) {
    db.prepare("INSERT INTO oauth_states (state, provider, return_to, created_at) VALUES (?, ?, ?, ?)")
      .run(state, provider, returnTo, new Date().toISOString());
  },
  consumeOAuthState(state, provider) {
    const row = db.prepare("SELECT * FROM oauth_states WHERE state = ? AND provider = ?").get(state, provider);
    if (!row) return null;
    db.prepare("DELETE FROM oauth_states WHERE state = ?").run(state);
    return row;
  },
  upsertAccount(account) {
    const now = new Date().toISOString();
    db.prepare(`INSERT INTO accounts
      (id, provider, email, display_name, status, color, unread_count, credential_cipher, last_synced_at, created_at, updated_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(provider, email) DO UPDATE SET
        display_name = excluded.display_name, status = excluded.status, credential_cipher = excluded.credential_cipher,
        last_synced_at = excluded.last_synced_at, updated_at = excluded.updated_at`)
      .run(account.id, account.provider, account.email, account.displayName, account.status ?? "connected", account.color ?? "teal",
        account.unreadCount ?? 0, account.credentialCipher ?? null, account.lastSyncedAt ?? now, now, now);
    return db.prepare("SELECT * FROM accounts WHERE provider = ? AND email = ?").get(account.provider, account.email);
  },
  updateAccountSync(id, cursor, status = "connected") {
    const now = new Date().toISOString();
    db.prepare("UPDATE accounts SET sync_cursor = ?, status = ?, last_synced_at = ?, updated_at = ? WHERE id = ?")
      .run(cursor ?? null, status, now, now, id);
  },
  upsertMessage(message) {
    const now = new Date().toISOString();
    const id = message.id;
    db.prepare(`INSERT INTO messages
      (id, account_id, provider_id, thread_id, sender_name, sender_email, recipients_json, subject, preview, body_html, body_text,
       received_at, is_read, is_starred, has_attachments, labels_json, synced_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, provider_id) DO UPDATE SET
        thread_id=excluded.thread_id, sender_name=excluded.sender_name, sender_email=excluded.sender_email,
        recipients_json=excluded.recipients_json, subject=excluded.subject, preview=excluded.preview,
        body_html=excluded.body_html, body_text=excluded.body_text, received_at=excluded.received_at,
        is_read=excluded.is_read, is_starred=excluded.is_starred, has_attachments=excluded.has_attachments,
        labels_json=excluded.labels_json, synced_at=excluded.synced_at`)
      .run(id, message.accountId, message.providerId, message.threadId ?? message.providerId, message.senderName ?? message.senderEmail,
        message.senderEmail ?? "unknown", JSON.stringify(message.recipients ?? []), message.subject || "(无主题)", message.preview ?? "",
        message.bodyHtml ?? null, message.bodyText ?? "", message.receivedAt ?? now, message.isRead ? 1 : 0,
        message.isStarred ? 1 : 0, message.hasAttachments ? 1 : 0, JSON.stringify(message.labels ?? []), now);
  },
};
