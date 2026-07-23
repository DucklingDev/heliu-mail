import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";

const root = new URL("../", import.meta.url);

test("frontend is the finished mailbox product", async () => {
  const [page, layout, css, packageJson, server, icons, favicon, mailData, api, authScreen, gmail, microsoft, qq, database, mime, ai] = await Promise.all([
    readFile(new URL("app/page.tsx", root), "utf8"),
    readFile(new URL("app/layout.tsx", root), "utf8"),
    readFile(new URL("app/globals.css", root), "utf8"),
    readFile(new URL("package.json", root), "utf8"),
    readFile(new URL("services/api/src/server.mjs", root), "utf8"),
    readFile(new URL("app/icons.tsx", root), "utf8"),
    readFile(new URL("public/favicon.svg", root), "utf8"),
    readFile(new URL("app/mail-data.ts", root), "utf8"),
    readFile(new URL("app/api.ts", root), "utf8"),
    readFile(new URL("app/auth-screen.tsx", root), "utf8"),
    readFile(new URL("services/api/src/providers/gmail.mjs", root), "utf8"),
    readFile(new URL("services/api/src/providers/microsoft.mjs", root), "utf8"),
    readFile(new URL("services/api/src/providers/qq.mjs", root), "utf8"),
    readFile(new URL("services/api/src/db.mjs", root), "utf8"),
    readFile(new URL("services/api/src/providers/mime.mjs", root), "utf8"),
    readFile(new URL("services/api/src/ai.mjs", root), "utf8"),
  ]);
  assert.match(page, /统一收件箱/);
  assert.match(page, /ConnectDialog/);
  assert.match(page, /ComposeDialog/);
  assert.match(api, /NEXT_PUBLIC_API_BASE_URL/);
  assert.match(api, /credentials:\s*"include"/);
  assert.match(page, /邮箱备注/);
  assert.match(page, /accountLabel/);
  assert.match(page, /SettingsView/);
  assert.match(page, /activeSection === "accounts"/);
  assert.match(page, /activeSection === "appearance"/);
  assert.match(page, /mailbox-settings-panel/);
  assert.match(page, /user-menu-status/);
  assert.match(page, /user-menu-action/);
  assert.match(page, /user-menu-logout/);
  assert.doesNotMatch(page, /connection-state is-live/);
  assert.doesNotMatch(page, /secondary-button connect-button/);
  assert.doesNotMatch(page, /className=\{`settings-button/);
  assert.match(page, />邮箱账号</);
  assert.match(page, />外观</);
  assert.match(page, /heliu\.theme/);
  assert.match(page, /prefers-color-scheme: dark/);
  assert.match(page, /跟随系统/);
  assert.match(page, /深色/);
  assert.match(page, /document\.documentElement\.dataset\.theme/);
  assert.doesNotMatch(page, /className="rail-accounts"/);
  assert.match(page, /OAuth 应用配置/);
  assert.match(page, /已保存的密钥不会显示或传回浏览器/);
  assert.match(page, /AppMark/);
  assert.match(page, /ProviderIcon/);
  assert.match(page, /邮件分配/);
  assert.match(page, /admin-role-badge/);
  assert.match(page, /canManageOAuth/);
  assert.match(page, /refreshMail/);
  assert.match(page, /同步中/);
  assert.match(page, /自动接收新邮件/);
  assert.match(page, /后台自动同步/);
  assert.match(page, />AI 助手</);
  assert.match(page, /DeepSeek、MiniMax 或 OpenAI/);
  assert.match(page, /runAi\("summarize"\)/);
  assert.match(page, /runAi\("translate"\)/);
  assert.match(page, /附件不会发送/);
  assert.match(page, /ai-provider-tabs/);
  assert.match(page, /已加密保存；留空则保持不变/);
  assert.match(page, /本地归档/);
  assert.match(page, /实际邮箱已删除，本地归档已保存/);
  assert.match(page, /isArchived: false/);
  assert.match(page, /\/api\/v1\/mail-state/);
  assert.match(page, /15_000/);
  assert.match(page, /EmailHtmlFrame/);
  assert.match(page, /replyOpen/);
  assert.match(page, /aria-label="关闭回复框"/);
  assert.match(page, /setReplyOpen\(false\)/);
  assert.match(page, /AttachmentGallery/);
  assert.match(page, /永久保存到本机 SQLite/);
  assert.doesNotMatch(page, /附件下载功能尚未开放/);
  assert.match(page, /Content-Security-Policy/);
  assert.match(page, /sandbox="allow-same-origin"/);
  assert.doesNotMatch(page, /sandbox="[^"]*allow-scripts/);
  assert.match(page, /加载更早的邮件/);
  assert.doesNotMatch(page, /相关资料\.xlsx|2\.8 MB/);
  assert.doesNotMatch(page, /notify\("邮箱已刷新"\)/);
  assert.match(page, /role="switch"/);
  assert.match(icons, /strokeWidth="1\.75"/);
  assert.match(icons, /export function AppMark/);
  assert.match(favicon, /多|<rect x="13" y="25"/);
  assert.doesNotMatch(page, /⌕|☆|★|＋|>收<|>稍<|>人<|>×/);
  assert.match(server, /\/api\/v1\/settings\/oauth/);
  assert.match(server, /\/api\/v1\/settings\/features/);
  assert.match(server, /\/api\/v1\/settings\/sync/);
  assert.match(server, /\/api\/v1\/settings\/ai/);
  assert.match(server, /aiMessageMatch/);
  assert.match(server, /encryptJson\(settings\)/);
  assert.match(server, /sendAttachment/);
  assert.match(server, /attachmentMatch/);
  assert.match(database, /CREATE TABLE IF NOT EXISTS attachments/);
  assert.match(database, /content BLOB NOT NULL/);
  assert.match(gmail, /loadAttachments/);
  assert.match(microsoft, /contentBytes/);
  assert.match(mime, /attachments,/);
  assert.match(server, /runAutoSyncCycle/);
  assert.match(server, /reconcileQqWatchers/);
  assert.match(server, /无法从实际邮箱删除邮件/);
  assert.match(gmail, /addLabelIds\.push\("TRASH"\)/);
  assert.match(microsoft, /destinationId: "deleteditems"/);
  assert.match(qq, /UID MOVE/);
  assert.match(qq, /UID EXPUNGE/);
  assert.match(server, /\/api\/v1\/auth\/register/);
  assert.match(server, /\/api\/v1\/auth\/login/);
  assert.match(server, /requireAdmin/);
  assert.match(server, /user\.role !== "admin"/);
  assert.match(server, /syncConnectedAccount/);
  assert.match(server, /return \{ imported, cursor:/);
  assert.match(server, /features\.ui:/);
  assert.match(server, /encryptJson\(features\)/);
  assert.match(server, /encryptJson\(saved\)/);
  assert.match(mailData, /features:\s*\{ assignment: false \}/);
  assert.match(mailData, /activeProvider:\s*"deepseek"/);
  assert.match(mailData, /role: "admin" \| "user"/);
  assert.match(mailData, /accounts:\s*\[\]/);
  assert.match(mailData, /revision:\s*"0:"/);
  assert.doesNotMatch(mailData, /Q3 产品路线评审|demo-q3/);
  assert.match(authScreen, /登录你的账号/);
  assert.match(authScreen, /创建本地账号/);
  assert.match(page, /退出登录/);
  assert.match(layout, /合流/);
  assert.match(layout, /lang="zh-CN"/);
  assert.match(css, /prefers-reduced-motion/);
  assert.match(css, /html\[data-theme="dark"\]/);
  assert.match(css, /\.user-menu-status/);
  assert.match(css, /--success-surface:/);
  assert.match(css, /background:\s*var\(--success-surface\)/);
  assert.match(css, /\.user-menu-action/);
  assert.match(css, /\.user-menu-logout/);
  assert.match(css, /appearance-settings-panel/);
  assert.match(css, /theme-option-list/);
  assert.match(css, /\.ai-settings-panel/);
  assert.match(css, /\.ai-mail-assistant/);
  assert.match(icons, /case "moon"/);
  assert.match(icons, /case "sun"/);
  assert.match(icons, /case "monitor"/);
  assert.match(icons, /case "chevronDown"/);
  assert.match(icons, /case "logOut"/);
  assert.match(icons, /case "sparkles"/);
  assert.match(icons, /case "languages"/);
  assert.match(ai, /deepseek-v4-flash/);
  assert.match(ai, /MiniMax-M2\.7/);
  assert.match(ai, /gpt-5\.6-luna/);
  assert.match(ai, /只处理用户提供的邮件内容/);
  assert.doesNotMatch(ai, /attachments/);
  assert.doesNotMatch(page, /SkeletonPreview|codex-preview/);
  assert.doesNotMatch(packageJson, /react-loading-skeleton/);
  assert.match(packageJson, /postal-mime/);
});

test("design tokens stay restrained and consistent", async () => {
  const [css, layout] = await Promise.all([
    readFile(new URL("app/globals.css", root), "utf8"),
    readFile(new URL("app/layout.tsx", root), "utf8"),
  ]);
  assert.match(css, /--primary:\s*oklch\(0\.45 0\.074 200\)/);
  assert.match(css, /--text-body:\s*1rem/);
  assert.match(css, /--font-sans:/);
  assert.doesNotMatch(css, /font-size:\s*(9|10|11)px/);
  assert.doesNotMatch(css, /font-weight:\s*(620|650|660|680|720|750|760)/);
  assert.doesNotMatch(layout, /next\/font\/google/);
  assert.doesNotMatch(css, /background-clip:\s*text/i);
  assert.doesNotMatch(css, /backdrop-filter/i);
  assert.doesNotMatch(css, /border-radius:\s*(3[2-9]|[4-9]\d)px/i);
});
