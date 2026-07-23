import crypto from "node:crypto";

const transientNetworkCodes = new Set([
  "ECONNRESET",
  "ECONNREFUSED",
  "EAI_AGAIN",
  "ENETDOWN",
  "ENETUNREACH",
  "ENOTFOUND",
  "ETIMEDOUT",
  "UND_ERR_CONNECT_TIMEOUT",
  "UND_ERR_SOCKET",
]);

function networkCode(error) {
  if (error?.name === "TimeoutError") return "ETIMEDOUT";
  return error?.cause?.code ?? error?.code ?? "";
}

function requestDefinitelyNotSent(error) {
  const code = networkCode(error);
  const message = `${error?.message ?? ""} ${error?.cause?.message ?? ""}`.toLowerCase();
  return ["EAI_AGAIN", "ENOTFOUND", "ECONNREFUSED", "UND_ERR_CONNECT_TIMEOUT"].includes(code)
    || message.includes("before secure tls connection was established");
}

function canRetryNetworkError(error, method) {
  const code = networkCode(error);
  if (!transientNetworkCodes.has(code)) return false;
  return ["GET", "HEAD", "OPTIONS"].includes(method) || requestDefinitelyNotSent(error);
}

function createRequestSignal(externalSignal, requestTimeoutMs) {
  if (!externalSignal && requestTimeoutMs <= 0) {
    return { signal: undefined, dispose() {} };
  }

  const controller = new AbortController();
  const forwardAbort = () => controller.abort(externalSignal.reason);
  if (externalSignal?.aborted) {
    forwardAbort();
  } else {
    externalSignal?.addEventListener("abort", forwardAbort, { once: true });
  }

  const timeout = requestTimeoutMs > 0
    ? setTimeout(() => {
        controller.abort(new DOMException(`Request timed out after ${requestTimeoutMs}ms`, "TimeoutError"));
      }, requestTimeoutMs)
    : null;

  return {
    signal: controller.signal,
    dispose() {
      if (timeout) clearTimeout(timeout);
      externalSignal?.removeEventListener("abort", forwardAbort);
    },
  };
}

export async function fetchWithTransientRetry(url, options = {}, {
  fetchImpl = fetch,
  retries = 2,
  baseDelayMs = 250,
  requestTimeoutMs = 30_000,
  delayImpl = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds)),
} = {}) {
  const method = String(options.method ?? "GET").toUpperCase();
  let attempt = 0;
  while (true) {
    const request = createRequestSignal(options.signal, requestTimeoutMs);
    let requestError;
    try {
      return await fetchImpl(url, { ...options, signal: request.signal });
    } catch (error) {
      requestError = error;
    } finally {
      request.dispose();
    }
    if (attempt >= retries || !canRetryNetworkError(requestError, method)) throw requestError;
    await delayImpl(baseDelayMs * (2 ** attempt));
    attempt += 1;
  }
}

export function networkErrorCode(error) {
  return networkCode(error) || "NETWORK_ERROR";
}

export function decodeBase64Url(value = "") {
  return decodeBase64UrlBuffer(value).toString("utf8");
}

export function decodeBase64UrlBuffer(value = "") {
  return Buffer.from(value.replace(/-/g, "+").replace(/_/g, "/"), "base64");
}

export function encodeBase64Url(value) {
  return Buffer.from(value, "utf8").toString("base64url");
}

export function embedCidImages(html = "", attachments = []) {
  let result = html;
  for (const attachment of attachments) {
    const contentId = String(attachment.contentId ?? "").replace(/^<|>$/g, "");
    if (!contentId || !attachment.mimeType?.startsWith("image/") || !attachment.content) continue;
    const escapedId = contentId.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    const content = Buffer.from(attachment.content);
    const dataUrl = `data:${attachment.mimeType};base64,${content.toString("base64")}`;
    result = result.replace(new RegExp(`cid:${escapedId}`, "gi"), dataUrl);
  }
  return result;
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
