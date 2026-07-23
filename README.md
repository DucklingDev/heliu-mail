# 合流邮箱

合流是一个面向个人与小团队的 Web 邮箱聚合项目。前端和后端完全分离，统一接入 Gmail、Microsoft 邮箱和 QQ 邮箱，并提供收件、搜索、星标、归档、稍后处理、回复、负责人和内部备注。

## 项目结构

```text
app/                       Web 前端（Vinext / React）
services/api/              独立 Node.js API
  src/providers/           Gmail、Microsoft、QQ 适配器
  src/db.mjs               SQLite 数据层
scripts/dev-all.mjs        同时启动前后端
```

前端只通过 HTTP API 访问邮件数据，不保存邮箱密码或 OAuth 令牌。后端使用 AES-256-GCM 加密邮箱凭据与 OAuth 应用密钥，SQLite 保存账户、邮件元数据、负责人、备注、OAuth 配置和同步游标。

## 本地运行

要求 Node.js `>=22.13.0` 和 pnpm。

```bash
pnpm install
pnpm dev:all
```

启动后：

- Web：`http://127.0.0.1:5173`
- API：`http://127.0.0.1:8787`
- 健康检查：`http://127.0.0.1:8787/health`

没有任何真实邮箱凭据时，项目会使用内置演示数据，所有主要界面和交互仍可体验。

## 配置真实邮箱

启动前后端后，点击页面右上角的“设置”，在“邮箱接入”中配置 Google 和 Microsoft OAuth。网页会显示需要登记到平台的授权回调地址；Client Secret 保存后不会再次显示或传回浏览器。

环境变量 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`MICROSOFT_CLIENT_ID` 和 `MICROSOFT_CLIENT_SECRET` 仍然兼容，但个人本地使用不需要手动编辑这些值。网页保存的配置会加密写入 SQLite，并优先于环境变量立即生效。

### Gmail

1. 在 Google Cloud Console 创建 Web OAuth 客户端并启用 Gmail API。
2. 将回调地址设置为 `http://127.0.0.1:8787/api/v1/oauth/google/callback`。
3. 在合流“设置 → 邮箱接入”中填写 Client ID 和 Client Secret，保存后回到“连接邮箱”继续 Google 授权。

后端使用 Gmail OAuth 服务端流程，首次同步读取收件箱，后续可基于 Gmail history 游标继续扩展增量同步。

### Microsoft 邮箱

1. 在 Microsoft Entra 中注册 Web 应用。
2. 添加 `Mail.ReadWrite`、`Mail.Send`、`User.Read` 和 `offline_access` 委托权限。
3. 将回调地址设置为 `http://127.0.0.1:8787/api/v1/oauth/microsoft/callback`。
4. 在合流“设置 → 邮箱接入”中填写 Client ID 和 Client Secret。个人与组织账号可以保留默认 Tenant `common`。

### QQ 邮箱

1. 在 QQ 邮箱网页设置中开启 IMAP/SMTP 服务。
2. 生成客户端授权码。
3. 在合流的“连接邮箱”页面输入完整 QQ 邮箱地址和授权码。

QQ 登录密码不会被使用。后端通过 `imap.qq.com:993` 和 `smtp.qq.com:465` 建立 TLS 连接。

## 常用命令

```bash
pnpm dev:web      # 只启动前端
pnpm dev:api      # 只启动 API
pnpm dev:all      # 同时启动
pnpm build        # 构建 Web
pnpm test         # 运行源码与 API 测试
```

## 上线前检查

- 将 `TOKEN_ENCRYPTION_KEY` 替换为至少 32 位的随机密钥。
- 将 `AUTH_MODE` 改为 `trusted-header`，并在可信反向代理或身份平台后运行 API。
- 使用 HTTPS，并限制 `WEB_ORIGIN`。
- 将 SQLite 换为托管 PostgreSQL，或保证 API 运行节点具有持久磁盘和备份。
- 配置后台任务定时调用账户同步接口，并为 Gmail/Graph 增加推送或增量同步游标。
