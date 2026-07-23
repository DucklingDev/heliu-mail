export type Provider = "gmail" | "microsoft" | "qq";

export type MailAccount = {
  id: string;
  provider: Provider;
  email: string;
  displayName: string;
  remark: string;
  status: "connected" | "syncing" | "error";
  color: string;
  unreadCount: number;
  lastSyncedAt?: string | null;
};

export type TeamMember = { id: string; name: string; initials: string };
export type MailNote = { id: string; messageId: string; authorName: string; body: string; createdAt: string };
export type Activity = { id: string; actorName: string; action: string; createdAt: string };

export type MailMessage = {
  id: string;
  accountId: string;
  providerId: string;
  threadId?: string | null;
  senderName: string;
  senderEmail: string;
  recipients: string[];
  subject: string;
  preview: string;
  bodyHtml?: string | null;
  bodyText: string;
  receivedAt: string;
  isRead: boolean;
  isStarred: boolean;
  isArchived?: boolean;
  isSnoozed?: boolean;
  hasAttachments: boolean;
  labels: string[];
  ownerId?: string | null;
  notes?: MailNote[];
  activity?: Activity[];
};

export type BootstrapData = {
  mode: "demo" | "connected";
  user: { id: string; name: string; email: string };
  teamMembers: TeamMember[];
  providerAvailability: Record<Provider, boolean>;
  features: { assignment: boolean };
  accounts: MailAccount[];
  messages: MailMessage[];
  selected: MailMessage | null;
};

const bodyQ3 = `大家好，周五下午我们会进行 Q3 路线评审。请各模块负责人在明天下午之前确认范围、依赖和仍未解决的风险。

这次评审希望重点回答两个问题：统一搜索是否进入首发版本，以及小团队协作功能要做到什么程度。

林禾，麻烦你汇总邮箱接入和同步服务的当前状态。谢谢。`;

export const fallbackBootstrap: BootstrapData = {
  mode: "demo",
  user: { id: "user_lin", name: "林禾", email: "linhe@heliu.team" },
  providerAvailability: { gmail: false, microsoft: false, qq: true },
  features: { assignment: false },
  teamMembers: [
    { id: "user_lin", name: "林禾", initials: "林" },
    { id: "user_zhou", name: "周恺", initials: "周" },
    { id: "user_su", name: "苏妍", initials: "苏" },
  ],
  accounts: [
    { id: "acct_gmail", provider: "gmail", email: "linhe@heliu.team", displayName: "工作 Gmail", remark: "主工作", status: "connected", color: "teal", unreadCount: 7 },
    { id: "acct_microsoft", provider: "microsoft", email: "linhe@contoso.cn", displayName: "Microsoft 365", remark: "公司账号", status: "connected", color: "blue", unreadCount: 3 },
    { id: "acct_qq", provider: "qq", email: "linhe@qq.com", displayName: "私人 QQ 邮箱", remark: "私人邮箱", status: "connected", color: "red", unreadCount: 2 },
  ],
  messages: [
    { id: "msg_q3", accountId: "acct_gmail", providerId: "demo-q3", threadId: "thread-q3", senderName: "苏妍", senderEmail: "suyan@heliu.team", recipients: ["产品组"], subject: "Q3 产品路线评审", preview: "请确认周五评审前需要冻结的范围和关键依赖。", bodyText: bodyQ3, receivedAt: "2026-07-23T09:42:00+08:00", isRead: false, isStarred: true, hasAttachments: true, labels: ["产品规划"], ownerId: "user_lin" },
    { id: "msg_budget", accountId: "acct_microsoft", providerId: "demo-budget", senderName: "财务中心", senderEmail: "finance@contoso.cn", recipients: ["林禾"], subject: "6 月云服务账单待确认", preview: "本月资源费用较上月增长 8.6%，请在本周五前完成归属确认。", bodyText: "林禾，你好：\n\n6 月云服务账单已经生成，请核对新增的同步服务资源，并在周五前确认成本中心。", receivedAt: "2026-07-23T09:18:00+08:00", isRead: false, isStarred: false, hasAttachments: true, labels: ["财务"], ownerId: null },
    { id: "msg_azure", accountId: "acct_microsoft", providerId: "demo-azure", senderName: "Microsoft Azure", senderEmail: "azure-noreply@microsoft.com", recipients: ["林禾"], subject: "配额调整申请已通过", preview: "华东区域的计算资源配额已更新，可以继续部署生产环境。", bodyText: "你的配额调整申请已通过。新的配额将在几分钟内生效。", receivedAt: "2026-07-22T17:26:00+08:00", isRead: true, isStarred: false, hasAttachments: false, labels: ["系统通知"], ownerId: null },
    { id: "msg_design", accountId: "acct_gmail", providerId: "demo-design", senderName: "陈骁", senderEmail: "chenxiao@heliu.team", recipients: ["产品组"], subject: "客户端动效反馈与录像", preview: "有两个关于离线搜索的反馈值得下周讨论。", bodyText: "本轮可用性测试已经结束。我整理了三个高频问题，重点是离线搜索和账号切换后的状态反馈。", receivedAt: "2026-07-22T15:10:00+08:00", isRead: true, isStarred: true, hasAttachments: true, labels: ["设计"], ownerId: "user_zhou" },
    { id: "msg_flight", accountId: "acct_gmail", providerId: "demo-flight", senderName: "飞书会议", senderEmail: "calendar@feishu.cn", recipients: ["林禾"], subject: "会议纪要：北极星指标复盘", preview: "本次会议确定以每周有效处理会话数作为下一阶段核心指标。", bodyText: "会议纪要已生成。行动项：补充同步成功率、首次收信时间和搜索延迟三项指标。", receivedAt: "2026-07-21T11:36:00+08:00", isRead: true, isStarred: false, hasAttachments: false, labels: ["会议"], ownerId: null },
    { id: "msg_github", accountId: "acct_gmail", providerId: "demo-github", senderName: "GitHub", senderEmail: "noreply@github.com", recipients: ["林禾"], subject: "Security alert for mail-sync", preview: "A dependency used by your repository has a new security update.", bodyText: "A dependency used by your repository has a new security update. Review the advisory and update when ready.", receivedAt: "2026-07-21T08:22:00+08:00", isRead: true, isStarred: false, hasAttachments: false, labels: ["开发"], ownerId: null },
    { id: "msg_home", accountId: "acct_qq", providerId: "demo-home", senderName: "妈妈", senderEmail: "family@qq.com", recipients: ["林禾"], subject: "周末回家吃饭吗？", preview: "你爸买了你喜欢的菜，回来前说一声。", bodyText: "周末回来吃饭吗？你爸买了你喜欢的菜。确定时间后提前说一声。", receivedAt: "2026-07-20T19:08:00+08:00", isRead: false, isStarred: false, hasAttachments: false, labels: ["家人"], ownerId: null },
  ],
  selected: null,
};

fallbackBootstrap.selected = {
  ...fallbackBootstrap.messages[0],
  notes: [
    { id: "note_qq", messageId: "msg_q3", authorName: "周恺", body: "QQ 邮箱需要授权码，不使用登录密码。接入说明里要单独提示。", createdAt: "2026-07-23T10:12:00+08:00" },
    { id: "note_scope", messageId: "msg_q3", authorName: "林禾", body: "先保证统一收件、搜索、归档和回复，自动分类放到下一阶段。", createdAt: "2026-07-23T10:28:00+08:00" },
  ],
  activity: [],
};
