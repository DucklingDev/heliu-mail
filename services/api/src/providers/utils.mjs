import crypto from "node:crypto";

export function decodeBase64Url(value = "") {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64").toString("utf8");
}

export function encodeBase64Url(value) {
  return Buffer.from(value, "utf8").toString("base64url");
}

export function headerMap(headers = []) {
  return Object.fromEntries(headers.map((header) => [header.name.toLowerCase(), decodeMimeWords(header.value)]));
}

export function parseAddress(value = "") {
  const match = value.match(/^(.*?)\s*<([^>]+)>$/);
  if (!match) return { name: value.split("@")[0] || "未知发件人", email: value };
  return { name: match[1].replace(/^"|"$/g, "").trim() || match[2].split("@")[0], email: match[2].trim() };
}

export function stripHtml(value = "") {
  return value
    .replace(/<style[\s\S]*?<\/style>/gi, " ")
    .replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n")
    .replace(/<[^>]+>/g, " ")
    .replace(/&nbsp;/g, " ")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/\n{3,}/g, "\n\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
}

export function decodeMimeWords(value = "") {
  return value.replace(/=\?([^?]+)\?([BQ])\?([^?]+)\?=/gi, (_, charset, encoding, content) => {
    try {
      const bytes = encoding.toUpperCase() === "B"
        ? Buffer.from(content, "base64")
        : Buffer.from(content.replace(/_/g, " ").replace(/=([0-9A-F]{2})/gi, (_m, hex) => String.fromCharCode(parseInt(hex, 16))), "binary");
      return bytes.toString(charset.toLowerCase().includes("utf") ? "utf8" : "latin1");
    } catch {
      return content;
    }
  });
}

export function parseRawHeaders(raw = "") {
  const unfolded = raw.replace(/\r?\n[ \t]+/g, " ");
  const result = {};
  for (const line of unfolded.split(/\r?\n/)) {
    const index = line.indexOf(":");
    if (index > 0) result[line.slice(0, index).trim().toLowerCase()] = decodeMimeWords(line.slice(index + 1).trim());
  }
  return result;
}

export function localMessageId(accountId, providerId) {
  return `msg_${crypto.createHash("sha1").update(`${accountId}:${providerId}`).digest("hex").slice(0, 18)}`;
}

export function truncate(value = "", length = 180) {
  const clean = stripHtml(value).replace(/\s+/g, " ").trim();
  return clean.length > length ? `${clean.slice(0, length - 1)}…` : clean;
}

export function escapeHtml(value = "") {
  return value.replace(/[&<>"']/g, (character) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[character]);
}
