import assert from "node:assert/strict";
import test from "node:test";
import { parseMimeMessage } from "../src/providers/mime.mjs";

test("QQ MIME parser decodes multipart HTML, quoted-printable text and attachments", async () => {
  const raw = Buffer.from([
    "From: =?UTF-8?B?5rWL6K+V5Y+R5Lu25Lq6?= <sender@example.com>",
    "To: owner@qq.com",
    "Subject: 工业和信息化部网站备案系统邮件通知",
    "Date: Thu, 23 Jul 2026 09:42:00 +0800",
    "Message-ID: <mime-test@example.com>",
    "MIME-Version: 1.0",
    'Content-Type: multipart/mixed; boundary="outer"',
    "",
    "--outer",
    'Content-Type: multipart/alternative; boundary="inner"',
    "",
    "--inner",
    "Content-Type: text/plain; charset=UTF-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    "=E4=BD=A0=E5=A5=BD=EF=BC=8C=E8=BF=99=E6=98=AF=E7=BA=AF=E6=96=87=E6=9C=AC=E6=AD=A3=E6=96=87=E3=80=82",
    "--inner",
    "Content-Type: text/html; charset=UTF-8",
    "Content-Transfer-Encoding: quoted-printable",
    "",
    '<html><body><h1>=E4=BD=A0=E5=A5=BD</h1><p><strong>HTML</strong> =E9=82=AE=E4=BB=B6</p><img src="cid:logo@example.com"></body></html>',
    "--inner--",
    "--outer",
    "Content-Type: image/png",
    "Content-Disposition: inline",
    "Content-ID: <logo@example.com>",
    "Content-Transfer-Encoding: base64",
    "",
    "iVBORw0KGgo=",
    "--outer",
    'Content-Type: text/plain; name="note.txt"',
    'Content-Disposition: attachment; filename="note.txt"',
    "Content-Transfer-Encoding: base64",
    "",
    "5rWL6K+V",
    "--outer--",
    "",
  ].join("\r\n"), "utf8");

  const message = await parseMimeMessage("account_qq", "100", raw, "* 1 FETCH (UID 100 FLAGS (\\Seen))");

  assert.equal(message.subject, "工业和信息化部网站备案系统邮件通知");
  assert.equal(message.senderName, "测试发件人");
  assert.match(message.bodyText, /你好，这是纯文本正文/);
  assert.match(message.bodyHtml, /<strong>HTML<\/strong> 邮件/);
  assert.match(message.bodyHtml, /src="data:image\/png;base64,iVBORw0KGgo="/);
  assert.equal(message.isRead, true);
  assert.equal(message.hasAttachments, true);
  assert.equal(message.attachments.length, 2);
  assert.equal(message.attachments[0].mimeType, "image/png");
  assert.equal(message.attachments[0].contentId, "logo@example.com");
  assert.deepEqual(message.attachments[0].content, Buffer.from("iVBORw0KGgo=", "base64"));
  assert.equal(message.attachments[1].filename, "note.txt");
  assert.equal(message.attachments[1].content.toString("utf8"), "测试");
  assert.doesNotMatch(message.bodyText, /=E4=BD=A0|Content-Type|--inner/);
});
