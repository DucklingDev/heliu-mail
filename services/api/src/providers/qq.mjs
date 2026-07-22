import tls from "node:tls";
import { decryptJson, encryptJson, randomId } from "../crypto.mjs";
import { localMessageId, parseAddress, parseRawHeaders, stripHtml, truncate } from "./utils.mjs";

function quote(value) {
  return `"${String(value).replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

class ImapConnection {
  constructor(host = "imap.qq.com", port = 993) {
    this.host = host;
    this.port = port;
    this.tag = 0;
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.waiter = null;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.socket = tls.connect({ host: this.host, port: this.port, servername: this.host, rejectUnauthorized: true });
      const onError = (error) => reject(error);
      this.socket.once("error", onError);
      this.socket.on("data", (chunk) => {
        this.buffer = Buffer.concat([this.buffer, chunk]);
        this.waiter?.();
      });
      const ready = () => {
        if (!this.buffer.toString("utf8").includes("\r\n")) return;
        this.socket.off("error", onError);
        const greeting = this.buffer.toString("utf8");
        if (!greeting.startsWith("* OK")) reject(new Error(`QQ IMAP rejected connection: ${greeting.slice(0, 120)}`));
        else resolve();
      };
      this.waiter = ready;
    });
  }

  command(command) {
    const tag = `A${String(++this.tag).padStart(4, "0")}`;
    this.buffer = Buffer.alloc(0);
    return new Promise((resolve, reject) => {
      const check = () => {
        const text = this.buffer.toString("utf8");
        const match = text.match(new RegExp(`(?:^|\\r\\n)${tag} (OK|NO|BAD)[^\\r\\n]*\\r\\n`, "i"));
        if (!match) return;
        this.waiter = null;
        if (match[1].toUpperCase() === "OK") resolve(this.buffer);
        else reject(new Error(`QQ IMAP command failed: ${match[0].trim()}`));
      };
      this.waiter = check;
      this.socket.once("error", reject);
      this.socket.write(`${tag} ${command}\r\n`);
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

function normalize(accountId, uid, headerText, bodyText, responseText) {
  const headers = parseRawHeaders(headerText);
  const sender = parseAddress(headers.from ?? "");
  const date = headers.date ? new Date(headers.date) : new Date();
  const flags = responseText.match(/FLAGS \(([^)]*)\)/i)?.[1] ?? "";
  const text = stripHtml(bodyText);
  return {
    id: localMessageId(accountId, uid), accountId, providerId: uid, threadId: headers["message-id"] ?? uid,
    senderName: sender.name, senderEmail: sender.email, recipients: [headers.to].filter(Boolean),
    subject: headers.subject || "(无主题)", preview: truncate(text), bodyText: text,
    receivedAt: Number.isNaN(date.valueOf()) ? new Date().toISOString() : date.toISOString(),
    isRead: flags.includes("\\Seen"), isStarred: flags.includes("\\Flagged"),
    hasAttachments: /content-disposition:\s*attachment/i.test(bodyText), labels: ["QQ 邮箱"],
  };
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
  async sync(account) {
    const credentials = decryptJson(account.credentialCipher);
    const messages = await withImap(credentials, async (connection) => {
      await connection.command("SELECT INBOX");
      const search = await connection.command("UID SEARCH ALL");
      const uids = parseSearch(search).slice(-30).reverse();
      const items = [];
      for (const uid of uids) {
        const response = await connection.command(`UID FETCH ${uid} (UID FLAGS BODY.PEEK[HEADER.FIELDS (FROM TO SUBJECT DATE MESSAGE-ID)] BODY.PEEK[TEXT]<0.16384>)`);
        const literals = literalParts(response);
        items.push(normalize(account.id, uid, literals[0]?.toString("utf8") ?? "", literals[1]?.toString("utf8") ?? "", response.toString("utf8")));
      }
      return items;
    });
    return { messages, cursor: messages[0]?.providerId ?? account.syncCursor };
  },
  async action(account, providerId, action, value) {
    const credentials = decryptJson(account.credentialCipher);
    return withImap(credentials, async (connection) => {
      await connection.command("SELECT INBOX");
      if (action === "read") await connection.command(`UID STORE ${providerId} ${value ? "+" : "-"}FLAGS.SILENT (\\Seen)`);
      if (action === "star") await connection.command(`UID STORE ${providerId} ${value ? "+" : "-"}FLAGS.SILENT (\\Flagged)`);
    });
  },
  async send(account, message) {
    return smtpSend(decryptJson(account.credentialCipher), message);
  },
};
