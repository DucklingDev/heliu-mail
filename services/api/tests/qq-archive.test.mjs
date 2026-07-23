import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import test from "node:test";
import { findTrashMailbox, ImapConnection } from "../src/providers/qq.mjs";

test("QQ archive locates an IMAP special-use trash mailbox", () => {
  const response = Buffer.from([
    '* LIST (\\HasNoChildren) "/" "INBOX"',
    '* LIST (\\HasNoChildren \\Trash) "/" "Deleted Messages"',
    "A0001 OK LIST completed",
    "",
  ].join("\r\n"));
  assert.equal(findTrashMailbox(response), "Deleted Messages");
});

test("QQ archive falls back to its conventional deleted-mail folder", () => {
  const response = Buffer.from([
    '* LIST (\\HasNoChildren) "/" "Sent Messages"',
    '* LIST (\\HasNoChildren) "/" "Deleted Messages"',
    "A0001 OK LIST completed",
    "",
  ].join("\r\n"));
  assert.equal(findTrashMailbox(response), "Deleted Messages");
});

test("QQ IMAP commands fail instead of hanging when the server stops responding", async () => {
  class SilentSocket extends EventEmitter {
    destroyed = false;

    write() {}

    destroy() {
      this.destroyed = true;
    }
  }

  const connection = new ImapConnection();
  connection.socket = new SilentSocket();

  await assert.rejects(
    connection.command("UID SEARCH ALL", 10),
    (error) => error.code === "ETIMEDOUT" && /UID timed out/.test(error.message),
  );
  assert.equal(connection.socket.destroyed, true);
});

test("QQ IMAP commands fail immediately when the server closes the socket", async () => {
  class ClosingSocket extends EventEmitter {
    destroyed = false;

    write() {
      queueMicrotask(() => {
        this.destroyed = true;
        this.emit("close");
      });
    }

    destroy() {
      this.destroyed = true;
    }
  }

  const connection = new ImapConnection();
  connection.socket = new ClosingSocket();

  await assert.rejects(
    connection.command("UID SEARCH ALL", 1_000),
    (error) => error.code === "ECONNRESET" && /closed before completion/.test(error.message),
  );
});
