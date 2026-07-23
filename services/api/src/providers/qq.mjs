import tls from "node:tls";
import { decryptJson, encryptJson, randomId } from "../crypto.mjs";
import { parseMimeMessage } from "./mime.mjs";
import { readSyncCursor, writeSyncCursor } from "./sync-cursor.mjs";

const IMAP_CONNECT_TIMEOUT_MS = 15_000;
const IMAP_COMMAND_INACTIVITY_MS = 30_000;
const IMAP_IDLE_STOP_TIMEOUT_MS = 10_000;

function quote(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

export class ImapConnection {
  constructor(host = "imap.qq.com", port = 993) {
    this.host = host;
    this.port = port;
    this.tag = 0;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiter = null;
  }

  connect(timeoutMs = IMAP_CONNECT_TIMEOUT_MS) {
    return new Promise((resolve, reject) => {
      this.socket = tls.connect({ host: this.host, port: this.port, servername: this.host, rejectUnauthorized: true });
      let settled = false;
      let timeoutTimer = null;
      const finish = (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timeoutTimer);
        this.waiter = null;
        this.socket?.off("error", onError);
        this.socket?.off("close", onClose);
        if (error) {
          this.socket?.destroy();
          reject(error);
        } else {
          resolve();
        }
      };
      const onError = (error) => finish(error);
      const onClose = () => {
        const error = new Error("QQ IMAP connection closed before the server greeting");
        error.code = "ECONNRESET";
        finish(error);
      };
      this.socket.once("error", onError);
      this.socket.once("close", onClose);
      this.socket.on("data", (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.waiter?.();
      });
      const ready = () => {
        if (!this.buffer.toString("utf8").includes("\r\n")) return;
        const greeting = this.buffer.toString("utf8");
        if (!greeting.startsWith("* OK")) finish(new Error(`QQ IMAP rejected connection: ${greeting.slice(0, 120)}`));
        else finish();
      };
      this.waiter = ready;
      timeoutTimer = setTimeout(() => {
        const error = new Error(`QQ IMAP connection timed out after ${Math.ceil(timeoutMs / 1000)} seconds`);
        error.code = "ETIMEDOUT";
        finish(error);
      }, timeoutMs);
    });
  }

  command(command, inactivityMs = IMAP_COMMAND_INACTIVITY_MS) {
    const tag = `A${String(++this.tag).padStart(4, "0")}`;
    const operation = String(command).trim().split(/\s+/, 1)[0]?.toUpperCase() || "COMMAND";
    this.buffer = Buffer.alloc(0);
    return new Promise((resolve, reject) => {
      let settled = false;
      let timeoutTimer = null;
      const cleanup = () => {
        clearTimeout(timeoutTimer);
        this.waiter = null;
        this.socket?.off("error", onError);
        this.socket?.off("close", onClose);
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve(this.buffer);
      };
      const onError = (error) => {
        finish(error);
      };
      const onClose = () => {
        const error = new Error(`QQ IMAP ${operation} connection closed before completion`);
        error.code = "ECONNRESET";
        finish(error);
      };
      const armTimeout = () => {
        clearTimeout(timeoutTimer);
        timeoutTimer = setTimeout(() => {
          const error = new Error(
            `QQ IMAP ${operation} timed out after ${Math.ceil(inactivityMs / 1000)} seconds of inactivity`,
          );
          error.code = "ETIMEDOUT";
          finish(error);
          this.socket?.destroy();
        }, inactivityMs);
      };
      const check = () => {
        if (settled) return;
        armTimeout();
        const text = this.buffer.toString("utf8");
        const match = text.match(new RegExp(`(?:^|\\r\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r\\n`, "i"));
        if (!match) return;
        if (match[1].toUpperCase() === "OK") finish();
        else finish(new Error(`QQ IMAP command failed: ${match[0].trim()}`));
      };
      this.waiter = check;
      this.socket.once("error", onError);
      this.socket.once("close", onClose);
      try {
        this.socket.write(`${tag} ${command}\r\n`);
        check();
      } catch (error) {
        finish(error);
      }
    });
  }

  idle({ onChange, onReady, signal, refreshMs = 28 * 60_000 }) {
    const tag = `A${String(++this.tag).padStart(4, "0")}`;
    this.buffer = Buffer.alloc(0);
    return new Promise((resolve, reject) => {
      let ready = false;
      let finishing = false;
      let settled = false;
      let seenExists = 0;
      let stopTimer = null;

      const cleanup = () => {
        clearTimeout(refreshTimer);
        clearTimeout(stopTimer);
        signal?.removeEventListener("abort", onAbort);
        this.socket?.off("error", onError);
        this.socket?.off("close", onClose);
        this.waiter = null;
      };
      const finish = (error) => {
        if (settled) return;
        settled = true;
        cleanup();
        if (error) reject(error);
        else resolve();
      };
      const stopIdle = () => {
        if (finishing || settled) return;
        finishing = true;
        if (ready && this.socket && !this.socket.destroyed) {
          this.socket.write("DONE\r\n");
          stopTimer = setTimeout(() => {
            const error = new Error("QQ IMAP IDLE stop timed out");
            error.code = "ETIMEDOUT";
            this.socket?.destroy();
            finish(error);
          }, IMAP_IDLE_STOP_TIMEOUT_MS);
        }
        else {
          const error = new Error("QQ IMAP IDLE stopped");
          error.name = "AbortError";
          this.socket?.destroy(error);
          finish(error);
        }
      };
      const onAbort = () => stopIdle();
      const onError = (error) => finish(error);
      const onClose = () => {
        const error = new Error("QQ IMAP IDLE connection closed");
        error.code = "ECONNRESET";
        finish(error);
      };
      const check = () => {
        const text = this.buffer.toString("utf8");
        if (!ready && /(?:^|\r\n)\+ [^\r\n]*\r\n/.test(text)) {
          ready = true;
          onReady?.();
        }
        const existsMatches = text.match(/\* \d+ EXISTS\r\n/gi) ?? [];
        while (seenExists < existsMatches.length) {
          seenExists += 1;
          if (ready) Promise.resolve(onChange?.()).catch(() => null);
        }
        const result = text.match(new RegExp(`(?:^|\\r\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r\\n`, "i"));
        if (!result) return;
        if (result[1].toUpperCase() === "OK") finish();
        else finish(new Error(`QQ IMAP IDLE failed: ${result[0].trim()}`));
      };
      const refreshTimer = setTimeout(stopIdle, refreshMs);
      this.waiter = check;
      this.socket.once("error", onError);
      this.socket.once("close", onClose);
      signal?.addEventListener("abort", onAbort, { once: true });
      if (signal?.aborted) return onAbort();
      this.socket.write(`${tag} IDLE\r\n`);
      check();
    });
  }

  close() {
    this.socket?.end();
  }
}

function literalParts(buffer) {
  const parts = [];
  let offset = 0;
  while (offset < buffer.length) {
    const text = buffer.subarray(offset).toString("latin1");
    const match = text.match(/\{(\d+)\}\r\n/);
    if (!match || match.index == null) break;
    const start = offset + match.index + Buffer.byteLength(match[0], "latin1");
    const length = Number(match[1]);
    parts.push(buffer.subarray(start, start + length));
    offset = start + length;
  }
  return parts;
}

function parseSearch(buffer) {
  const match = buffer.toString("utf8").match(/\* SEARCH([^\r\n]*)/i);
  return (match?.[1] ?? "").trim().split(/\s+/).filter(Boolean);
}

export function findTrashMailbox(buffer) {
  const candidates = buffer.toString("utf8").split("\r\n").flatMap((line) => {
    const match = line.match(/^\* LIST \(([^)]*)\) (?:"(?:[^"\\]|\\.)*"|NIL) (.+)$/i);
    if (!match) return [];
    const flags = match[1];
    const rawName = match[2].trim();
    const name = rawName.startsWith('"') && rawName.endsWith('"')
      ? rawName.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, "\\")
      : rawName;
    return [{ flags, name }];
  });
  return candidates.find((item) => /\\Trash\b/i.test(item.flags))?.name
    ?? candidates.find((item) => /^(Deleted Messages|Trash|Deleted Items)$/i.test(item.name))?.name
    ?? null;
}

async function withImap(credentials, work) {
  const connection = new ImapConnection(credentials.imapHost ?? "imap.qq.com", Number(credentials.imapPort ?? 993));
  await connection.connect();
  try {
    await connection.command(`LOGIN ${quote(credentials.email)} ${quote(credentials.authCode)}`);
    await connection.command('ID ("name" "合流" "version" "0.1" "vendor" "Heliu")').catch(() => null);
    return await work(connection);
  } finally {
    connection.command("LOGOUT").catch(() => null);
    connection.close();
  }
}

function smtpRead(socket, expected) {
  return new Promise((resolve, reject) => {
    let data = "";
    const onData = (chunk) => {
      data += chunk.toString("utf8");
      const lines = data.split("\r\n").filter(Boolean);
      const final = lines.findLast((line) => /^\d{3} /.test(line));
      if (!final) return;
      socket.off("data", onData);
      const code = Number(final.slice(0, 3));
      if (expected.includes(code)) resolve(data);
      else reject(new Error(`QQ SMTP returned ${final}`));
    };
    socket.on("data", onData);
    socket.once("error", reject);
  });
}

async function smtpCommand(socket, command, expected = [250]) {
  const response = smtpRead(socket, expected);
  socket.write(`${command}\r\n`);
  return response;
}

async function smtpSend(credentials, message) {
  const host = credentials.smtpHost ?? "smtp.qq.com";
  const socket = tls.connect({ host, port: Number(credentials.smtpPort ?? 465), servername: host, rejectUnauthorized: true });
  await smtpRead(socket, [220]);
  try {
    await smtpCommand(socket, "EHLO heliu.local", [250]);
    await smtpCommand(socket, "AUTH LOGIN", [334]);
    await smtpCommand(socket, Buffer.from(credentials.email).toString("base64"), [334]);
    await smtpCommand(socket, Buffer.from(credentials.authCode).toString("base64"), [235]);
    await smtpCommand(socket, `MAIL FROM:<${credentials.email}>`, [250]);
    for (const recipient of message.to) await smtpCommand(socket, `RCPT TO:<${recipient}>`, [250, 251]);
    await smtpCommand(socket, "DATA", [354]);
    const subject = `=?UTF-8?B?${Buffer.from(message.subject).toString("base64")}?=`;
    const body = Buffer.from(message.body, "utf8").toString("base64").replace(/(.{76})/g, "$1\r\n");
    const headers = [
      `From: <${credentials.email}>`, `To: ${message.to.join(", ")}`, `Subject: ${subject}`,
      `Date: ${new Date().toUTCString()}`, "MIME-Version: 1.0", "Content-Type: text/plain; charset=UTF-8",
      "Content-Transfer-Encoding: base64", "",
    ];
    const response = smtpRead(socket, [250]);
    socket.write(`${headers.join("\r\n")}${body}\r\n.\r\n`);
    await response;
    await smtpCommand(socket, "QUIT", [221]);
  } finally {
    socket.end();
  }
}

export const qqProvider = {
  id: "qq",
  connect({ email, authCode }) {
    if (!/@qq\.com$/i.test(email)) throw new Error("请输入完整的 QQ 邮箱地址");
    if (!authCode || authCode.length < 12) throw new Error("请输入 QQ 邮箱生成的客户端授权码");
    return {
      id: randomId("acct"), provider: "qq", email, displayName: "QQ 邮箱", status: "connected", color: "red",
      unreadCount: 0, credentialCipher: encryptJson({ email, authCode, imapHost: "imap.qq.com", imapPort: 993, smtpHost: "smtp.qq.com", smtpPort: 465 }),
    };
  },
  async test(account) {
    const credentials = decryptJson(account.credentialCipher);
    return withImap(credentials, async (connection) => {
      await connection.command("SELECT INBOX");
      return true;
    });
  },
  async sync(account, onMessage = () => {}) {
    const credentials = decryptJson(account.credentialCipher);
    const previous = readSyncCursor(account.syncCursor, "qq");
    let imported = 0;
    let newest = previous.newest;
    await withImap(credentials, async (connection) => {
      await connection.command("SELECT INBOX");
      const search = await connection.command("UID SEARCH ALL");
      const allUids = parseSearch(search);
      newest = allUids.at(-1) ?? newest;
      const previousIndex = previous.historyComplete && previous.newest
        ? allUids.indexOf(String(previous.newest))
        : -1;
      const pending = previousIndex >= 0 ? allUids.slice(previousIndex + 1) : allUids;
      for (const uid of pending.reverse()) {
        const response = await connection.command(`UID FETCH ${uid} (UID FLAGS BODY.PEEK[])`);
        const rawMessage = literalParts(response)[0];
        if (!rawMessage) continue;
        await onMessage(await parseMimeMessage(account.id, uid, rawMessage, response.toString("utf8")));
        imported += 1;
      }
    });
    return { count: imported, cursor: writeSyncCursor("qq", newest) };
  },
  async watch(account, onChange, { signal, onReady, refreshMs } = {}) {
    const credentials = decryptJson(account.credentialCipher);
    return withImap(credentials, async (connection) => {
      const capabilities = await connection.command("CAPABILITY");
      if (!/\bIDLE\b/i.test(capabilities.toString("utf8"))) {
        throw new Error("QQ IMAP server does not advertise IDLE");
      }
      await connection.command("SELECT INBOX");
      await connection.idle({ onChange, onReady, signal, refreshMs });
    });
  },
  async action(account, providerId, action, value) {
    const credentials = decryptJson(account.credentialCipher);
    return withImap(credentials, async (connection) => {
      await connection.command("SELECT INBOX");
      if (action === "archive") {
        const capabilities = (await connection.command("CAPABILITY")).toString("utf8");
        const trashMailbox = findTrashMailbox(await connection.command('LIST "" "*"'));
        if (trashMailbox && /\bMOVE\b/i.test(capabilities)) {
          try {
            await connection.command(`UID MOVE ${providerId} ${quote(trashMailbox)}`);
            return;
          } catch {
            // Some QQ accounts advertise MOVE but reject it for system folders.
          }
        }
        if (trashMailbox) {
          try {
            await connection.command(`UID COPY ${providerId} ${quote(trashMailbox)}`);
          } catch {
            // If the trash folder is unavailable, fall through to IMAP deletion.
          }
        }
        await connection.command(`UID STORE ${providerId} +FLAGS.SILENT (\\Deleted)`);
        if (/\bUIDPLUS\b/i.test(capabilities)) await connection.command(`UID EXPUNGE ${providerId}`);
        else await connection.command("EXPUNGE");
        return;
      }
      if (action === "read") await connection.command(`UID STORE ${providerId} ${value ? "+" : "-"}FLAGS.SILENT (\\Seen)`);
      if (action === "star") await connection.command(`UID STORE ${providerId} ${value ? "+" : "-"}FLAGS.SILENT (\\Flagged)`);
    });
  },
  async send(account, message) {
    return smtpSend(decryptJson(account.credentialCipher), message);
  },
};
