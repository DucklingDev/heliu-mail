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

export type AppUser = {
  id: string;
  name: string;
  email: string;
  role: "admin" | "user";
};

export type TeamMember = { id: string; name: string; initials: string };
export type MailNote = { id: string; messageId: string; authorName: string; body: string; createdAt: string };
export type Activity = { id: string; actorName: string; action: string; createdAt: string };
export type MailAttachment = {
  id: string;
  messageId: string;
  filename: string;
  mimeType: string;
  disposition: "inline" | "attachment";
  contentId?: string | null;
  size: number;
};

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
  attachments?: MailAttachment[];
  labels: string[];
  ownerId?: string | null;
  notes?: MailNote[];
  activity?: Activity[];
};

export type BootstrapData = {
  mode: "connected";
  user: AppUser;
  teamMembers: TeamMember[];
  providerAvailability: Record<Provider, boolean>;
  features: { assignment: boolean };
  ai: {
    configured: boolean;
    activeProvider: "deepseek" | "minimax" | "openai";
    providerLabel: string;
    model: string;
  };
  accounts: MailAccount[];
  messages: MailMessage[];
  hasMore: boolean;
  revision: string;
  selected: MailMessage | null;
};

export const emptyBootstrap: BootstrapData = {
  mode: "connected",
  user: { id: "", name: "", email: "", role: "user" },
  providerAvailability: { gmail: false, microsoft: false, qq: true },
  features: { assignment: false },
  ai: {
    configured: false,
    activeProvider: "deepseek",
    providerLabel: "DeepSeek",
    model: "deepseek-v4-flash",
  },
  teamMembers: [],
  accounts: [],
  messages: [],
  hasMore: false,
  revision: "0:",
  selected: null,
};
