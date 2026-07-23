import PostalMime from "postal-mime";
import { localMessageId, stripHtml, truncate } from "./utils.mjs";

function addressText(address) {
  if (!address) return "";
  return address.address || address.name || "";
}

function escapeRegExp(value) {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function embedInlineImages(html, attachments = []) {
  let result = html;
  for (const attachment of attachments) {
    const contentId = String(attachment.contentId ?? "").replace(/^<|>$/g, "");
    if (!contentId || !attachment.mimeType?.startsWith("image/") || !attachment.content) continue;
    const content = typeof attachment.content === "string"
      ? Buffer.from(attachment.content, "base64")
      : Buffer.from(attachment.content);
    const dataUrl = `data:${attachment.mimeType};base64,${content.toString("base64")}`;
    result = result.replace(new RegExp(`cid:${escapeRegExp(contentId)}`, "gi"), dataUrl);
  }
  return result;
}

function normalizeAttachments(attachments = []) {
  return attachments.map((attachment, index) => {
    const content = typeof attachment.content === "string"
      ? Buffer.from(attachment.content, "base64")
      : Buffer.from(attachment.content ?? []);
    const mimeType = attachment.mimeType || "application/octet-stream";
    const contentId = String(attachment.contentId ?? "").replace(/^<|>$/g, "");
    const extension = mimeType.startsWith("image/") ? `.${mimeType.slice(6).replace("jpeg", "jpg")}` : "";
    return {
      filename: attachment.filename || `attachment-${index + 1}${extension}`,
      mimeType,
      disposition: attachment.disposition || (contentId ? "inline" : "attachment"),
      contentId: contentId || null,
      content,
    };
  });
}

export async function parseMimeMessage(accountId, providerId, rawMessage, responseText = "") {
  const parsed = await PostalMime.parse(rawMessage);
  const sender = parsed.from ?? {};
  const receivedAt = parsed.date ? new Date(parsed.date) : new Date();
  const flags = responseText.match(/FLAGS \(([^)]*)\)/i)?.[1] ?? "";
  const bodyHtml = typeof parsed.html === "string" && parsed.html.trim()
    ? embedInlineImages(parsed.html, parsed.attachments)
    : null;
  const bodyText = (parsed.text || stripHtml(bodyHtml || "")).trim();
  const attachments = normalizeAttachments(parsed.attachments);

  return {
    id: localMessageId(accountId, providerId),
    accountId,
    providerId,
    threadId: parsed.messageId || providerId,
    senderName: sender.name || sender.address || "未知发件人",
    senderEmail: sender.address || "",
    recipients: (parsed.to ?? []).map(addressText).filter(Boolean),
    subject: parsed.subject || "(无主题)",
    preview: truncate(bodyText),
    bodyHtml,
    bodyText,
    receivedAt: Number.isNaN(receivedAt.valueOf()) ? new Date().toISOString() : receivedAt.toISOString(),
    isRead: flags.includes("\\Seen"),
    isStarred: flags.includes("\\Flagged"),
    hasAttachments: Boolean(attachments.length),
    attachments,
    labels: ["QQ 邮箱"],
  };
}
