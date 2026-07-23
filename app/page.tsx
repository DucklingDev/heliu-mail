"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ApiError, apiRequest, getApiBase } from "./api";
import { AuthScreen } from "./auth-screen";
import {
  emptyBootstrap,
  type BootstrapData,
  type MailAccount,
  type MailAttachment,
  type MailMessage,
  type Provider,
} from "./mail-data";
import { AppMark, Icon, ProviderIcon } from "./icons";

const DISPLAY_TIME_ZONE = "Asia/Shanghai";
const DEFAULT_MESSAGE_PAGE_SIZE = 60;
const ARCHIVE_MESSAGE_PAGE_SIZE = 30;
const OVERLAY_EXIT_MS = 140;

function useAnimatedDismiss(onClose: () => void) {
  const [closing, setClosing] = useState(false);
  const closeRef = useRef(onClose);
  const timerRef = useRef<number | null>(null);

  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);

  useEffect(() => () => {
    if (timerRef.current) window.clearTimeout(timerRef.current);
  }, []);

  const requestClose = useCallback(() => {
    if (closing) return;
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      closeRef.current();
      return;
    }
    setClosing(true);
    timerRef.current = window.setTimeout(() => closeRef.current(), OVERLAY_EXIT_MS);
  }, [closing]);

  return { closing, requestClose };
}

type Filter = "all" | "unread" | "starred" | "snoozed" | "assigned" | "archived";
type AuthStatus = "checking" | "authenticated" | "unauthenticated" | "unavailable";
type OAuthProviderId = "google" | "microsoft";
type AiProviderId = "deepseek" | "minimax" | "openai";
type AiAction = "summarize" | "translate";
type ThemePreference = "system" | "light" | "dark";
type SettingsSection = "accounts" | "appearance" | "features" | "sync" | "ai" | "oauth";
type OAuthProviderSetting = {
  configured: boolean;
  clientId: string;
  hasClientSecret: boolean;
  redirectUri: string;
  source: "database" | "environment" | "none";
  tenant?: string;
};
type OAuthSettingsPayload = { providers: Record<OAuthProviderId, OAuthProviderSetting> };
type FeatureSettingsPayload = { features: { assignment: boolean } };
type AutoSyncSettings = { enabled: boolean; intervalMinutes: number };
type AutoSyncStatus = {
  workerActive: boolean;
  running: boolean;
  lastCycleAt: string | null;
  lastSuccessAt: string | null;
  lastError: string | null;
  activeAccounts: number;
  idleConnections: number;
};
type AutoSyncPayload = {
  settings: AutoSyncSettings;
  status: AutoSyncStatus;
  intervals: number[];
};
type AiProviderSetting = {
  id: AiProviderId;
  label: string;
  baseUrl: string;
  model: string;
  hasApiKey: boolean;
  configured: boolean;
  active: boolean;
};
type AiSettingsPayload = {
  settings: {
    activeProvider: AiProviderId;
    configured: boolean;
    providers: Record<AiProviderId, AiProviderSetting>;
  };
  languages: Record<string, string>;
};
type AiResult = {
  action: AiAction;
  content: string;
  provider: AiProviderId;
  providerLabel: string;
  model: string;
  targetLanguage?: string;
  targetLanguageLabel?: string;
};

const AI_TRANSLATION_LANGUAGES = {
  "zh-CN": "简体中文",
  en: "英语",
  ja: "日语",
  ko: "韩语",
  fr: "法语",
  de: "德语",
  es: "西班牙语",
};

function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "邮";
}

function timeLabel(value: string) {
  const date = new Date(value);
  const now = new Date("2026-07-23T12:00:00+08:00");
  const dayFormatter = new Intl.DateTimeFormat("en-CA", {
    timeZone: DISPLAY_TIME_ZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  });
  const messageDay = dayFormatter.format(date);
  const today = dayFormatter.format(now);
  const yesterday = dayFormatter.format(
    new Date(now.getTime() - 24 * 60 * 60 * 1000),
  );

  if (messageDay === today) {
    return new Intl.DateTimeFormat("zh-CN", {
      timeZone: DISPLAY_TIME_ZONE,
      hour: "2-digit",
      minute: "2-digit",
      hour12: false,
    }).format(date);
  }
  if (messageDay === yesterday) return "昨天";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: DISPLAY_TIME_ZONE,
    month: "numeric",
    day: "numeric",
  }).format(date);
}

function providerName(provider: Provider) {
  if (provider === "gmail") return "Gmail";
  if (provider === "microsoft") return "Microsoft";
  return "QQ";
}

function accountLabel(account?: MailAccount | null) {
  return account?.remark?.trim() || account?.displayName || account?.email || "邮箱";
}

function activityLabel(action: string) {
  return ({ assigned: "接手了这封邮件", unassigned: "取消了负责人", noted: "添加了内部备注", archive: "从实际邮箱删除并保存在本地归档", read: "更新了已读状态", star: "更新了星标" } as Record<string, string>)[action] ?? action;
}

function fullTimeLabel(value?: string | null) {
  if (!value) return "尚未完成自动同步";
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: DISPLAY_TIME_ZONE,
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(value));
}

function EmailHtmlFrame({ html, subject }: { html: string; subject: string }) {
  const frameRef = useRef<HTMLIFrameElement>(null);
  const srcDoc = useMemo(() => `<!doctype html>
<html>
  <head>
    <meta charset="utf-8">
    <meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: http: https:; style-src 'unsafe-inline' http: https:; font-src data: http: https:; script-src 'none'; connect-src 'none'; object-src 'none'; frame-src 'none'; form-action 'none'; base-uri 'none'">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <style>
      :root { color-scheme: light; }
      html, body { margin: 0; padding: 0; overflow: hidden; background: #fff; color: #18282b; }
      body { overflow-wrap: anywhere; font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans SC", Arial, sans-serif; line-height: 1.6; }
      img { max-width: 100% !important; height: auto !important; }
      table { max-width: 100% !important; }
      pre { white-space: pre-wrap; }
    </style>
  </head>
  <body>${html}</body>
</html>`, [html]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!frame) return;

    let observedImages: HTMLImageElement[] = [];
    let animationFrame = 0;
    let followupFrame = 0;
    let disposed = false;

    const measure = () => {
      const document = frame.contentDocument;
      if (!document?.body) return;

      frame.style.height = "240px";
      const contentHeight = Math.ceil(Math.max(
        document.body.scrollHeight,
        document.body.offsetHeight,
        document.body.getBoundingClientRect().height,
        document.documentElement.scrollHeight,
        document.documentElement.offsetHeight,
      ));
      frame.style.height = `${Math.max(240, contentHeight)}px`;
    };

    const scheduleResize = () => {
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(followupFrame);
      animationFrame = requestAnimationFrame(() => {
        measure();
        followupFrame = requestAnimationFrame(measure);
      });
    };

    const disconnectDocument = () => {
      observedImages.forEach((image) => {
        image.removeEventListener("load", scheduleResize);
        image.removeEventListener("error", scheduleResize);
      });
      observedImages = [];
    };

    const connectDocument = () => {
      disconnectDocument();
      const document = frame.contentDocument;
      if (!document?.body) return;

      observedImages = Array.from(document.images);
      observedImages.forEach((image) => {
        image.addEventListener("load", scheduleResize);
        image.addEventListener("error", scheduleResize);
      });
      void document.fonts?.ready.then(() => {
        if (!disposed) scheduleResize();
      });
      scheduleResize();
    };

    frame.addEventListener("load", connectDocument);
    window.addEventListener("resize", scheduleResize);
    if (frame.contentDocument?.readyState === "complete") connectDocument();

    return () => {
      disposed = true;
      frame.removeEventListener("load", connectDocument);
      window.removeEventListener("resize", scheduleResize);
      disconnectDocument();
      cancelAnimationFrame(animationFrame);
      cancelAnimationFrame(followupFrame);
    };
  }, [srcDoc]);

  return (
    <iframe
      ref={frameRef}
      className="mail-html-frame"
      title={`${subject}的 HTML 正文`}
      sandbox="allow-same-origin"
      referrerPolicy="no-referrer"
      scrolling="no"
      srcDoc={srcDoc}
    />
  );
}

function attachmentUrl(messageId: string, attachmentId: string, download = false) {
  const base = `${getApiBase()}/api/v1/messages/${encodeURIComponent(messageId)}/attachments/${encodeURIComponent(attachmentId)}`;
  return download ? `${base}?download=1` : base;
}

function fileSizeLabel(size: number) {
  if (size < 1024) return `${size} B`;
  if (size < 1024 * 1024) return `${(size / 1024).toFixed(size < 10 * 1024 ? 1 : 0)} KB`;
  return `${(size / (1024 * 1024)).toFixed(1)} MB`;
}

function AttachmentGallery({ messageId, attachments }: { messageId: string; attachments: MailAttachment[] }) {
  const images = attachments.filter((attachment) => attachment.mimeType.startsWith("image/"));
  const files = attachments.filter((attachment) => !attachment.mimeType.startsWith("image/"));
  return (
    <section className="stored-attachments" aria-label="永久保存在本地的附件">
      <header>
        <span><Icon name="download" size={16} /></span>
        <div><h3>本地附件</h3><p>{attachments.length} 个附件已永久保存到本机 SQLite</p></div>
      </header>
      {images.length ? (
        <div className="attachment-images">
          {images.map((attachment) => (
            <a
              href={attachmentUrl(messageId, attachment.id, true)}
              key={attachment.id}
              title={`下载 ${attachment.filename}`}
            >
              <img
                alt={attachment.filename}
                loading="lazy"
                src={attachmentUrl(messageId, attachment.id)}
              />
              <span><b>{attachment.filename}</b><small>{fileSizeLabel(attachment.size)}</small></span>
            </a>
          ))}
        </div>
      ) : null}
      {files.length ? (
        <div className="attachment-files">
          {files.map((attachment) => (
            <a href={attachmentUrl(messageId, attachment.id, true)} key={attachment.id}>
              <b>{attachment.filename.split(".").pop()?.slice(0, 4).toUpperCase() || "FILE"}</b>
              <span><strong>{attachment.filename}</strong><small>{fileSizeLabel(attachment.size)} · 已保存在本地</small></span>
              <Icon name="download" size={16} />
            </a>
          ))}
        </div>
      ) : null}
    </section>
  );
}

export default function Home() {
  const [data, setData] = useState<BootstrapData>(emptyBootstrap);
  const [messages, setMessages] = useState<MailMessage[]>([]);
  const [selected, setSelected] = useState<MailMessage | null>(null);
  const [selectedId, setSelectedId] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [listLoading, setListLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [hasMore, setHasMore] = useState(false);
  const [syncingMail, setSyncingMail] = useState(false);
  const [authStatus, setAuthStatus] = useState<AuthStatus>("checking");
  const [toast, setToast] = useState("");
  const [connectProvider, setConnectProvider] = useState<Provider | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsSection, setSettingsSection] = useState<SettingsSection>("accounts");
  const [themePreference, setThemePreference] = useState<ThemePreference>("system");
  const [themePreferenceLoaded, setThemePreferenceLoaded] = useState(false);
  const [userMenuOpen, setUserMenuOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<"list" | "message">("list");
  const [noteDraft, setNoteDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [replyOpen, setReplyOpen] = useState(false);
  const [sending, setSending] = useState(false);
  const [aiBusy, setAiBusy] = useState<AiAction | null>(null);
  const [aiResult, setAiResult] = useState<(AiResult & { messageId: string }) | null>(null);
  const [translationLanguage, setTranslationLanguage] = useState("zh-CN");
  const searchRef = useRef<HTMLInputElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const userMenuRef = useRef<HTMLDivElement>(null);
  const messageListRef = useRef<HTMLDivElement>(null);
  const archiveLoadMoreRef = useRef<HTMLButtonElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const mailRevision = useRef("0:");
  const aiRequestMessageId = useRef("");
  const listRequestId = useRef(0);
  const loadedListKey = useRef("");
  const apiConnected = authStatus === "authenticated";
  const pageSize = filter === "archived" ? ARCHIVE_MESSAGE_PAGE_SIZE : DEFAULT_MESSAGE_PAGE_SIZE;
  const listQueryKey = `${accountFilter}\u0000${filter}\u0000${query.trim()}`;
  const listBusy = loading || listLoading;

  useEffect(() => {
    let nextPreference: ThemePreference = "system";
    try {
      const saved = window.localStorage.getItem("heliu.theme");
      if (saved === "system" || saved === "light" || saved === "dark") nextPreference = saved;
    } catch {
      // Persistent storage is optional; keep the system theme if it is unavailable.
    }
    const timer = window.setTimeout(() => {
      setThemePreference(nextPreference);
      setThemePreferenceLoaded(true);
    }, 0);
    return () => window.clearTimeout(timer);
  }, []);

  useEffect(() => {
    if (!themePreferenceLoaded) return;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const applyTheme = () => {
      const resolved = themePreference === "system"
        ? (media.matches ? "dark" : "light")
        : themePreference;
      document.documentElement.dataset.theme = resolved;
      document.documentElement.style.colorScheme = resolved;
    };
    applyTheme();
    try {
      window.localStorage.setItem("heliu.theme", themePreference);
    } catch {
      // Private browsing can reject persistent storage; the active theme still works.
    }
    if (themePreference === "system") media.addEventListener("change", applyTheme);
    return () => media.removeEventListener("change", applyTheme);
  }, [themePreference, themePreferenceLoaded]);

  useEffect(() => {
    if (!userMenuOpen) return;
    const closeMenu = (event: PointerEvent) => {
      if (!userMenuRef.current?.contains(event.target as Node)) setUserMenuOpen(false);
    };
    window.addEventListener("pointerdown", closeMenu);
    return () => window.removeEventListener("pointerdown", closeMenu);
  }, [userMenuOpen]);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2800);
  }, []);

  const mergeAccount = useCallback((account: MailAccount) => {
    setData((current) => {
      const exists = current.accounts.some((item) => item.id === account.id);
      return {
        ...current,
        accounts: exists
          ? current.accounts.map((item) => item.id === account.id ? account : item)
          : [...current.accounts, account],
      };
    });
  }, []);

  const loadBootstrap = useCallback(async () => {
    setLoading(true);
    try {
      const payload = await apiRequest<BootstrapData>("/api/v1/bootstrap");
      setData({
        ...payload,
        features: payload.features ?? { assignment: false },
        ai: payload.ai ?? emptyBootstrap.ai,
      });
      setMessages(payload.messages);
      setHasMore(Boolean(payload.hasMore));
      loadedListKey.current = "all\u0000all\u0000";
      mailRevision.current = payload.revision;
      setSelected(payload.selected ?? payload.messages[0] ?? null);
      setSelectedId(payload.selected?.id ?? payload.messages[0]?.id ?? "");
      setAiResult(null);
      setAiBusy(null);
      setAccountFilter("all");
      setAuthStatus("authenticated");
    } catch (error) {
      setData(emptyBootstrap);
      setMessages([]);
      setHasMore(false);
      loadedListKey.current = "";
      mailRevision.current = "0:";
      setSelected(null);
      setSelectedId("");
      setAiResult(null);
      setAiBusy(null);
      setAuthStatus(error instanceof ApiError && error.status === 401 ? "unauthenticated" : "unavailable");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      void loadBootstrap();
    }, 0);
    return () => window.clearTimeout(timer);
  }, [loadBootstrap]);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  useEffect(() => {
    if (!apiConnected || loading) return;
    const requestId = ++listRequestId.current;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setListLoading(true);
      const params = new URLSearchParams({ limit: String(pageSize) });
      if (accountFilter !== "all") params.set("account", accountFilter);
      if (filter !== "all") params.set("filter", filter);
      if (query.trim()) params.set("q", query.trim());
      try {
        const payload = await apiRequest<{ messages: MailMessage[]; hasMore: boolean }>(
          `/api/v1/messages?${params}`,
          { signal: controller.signal },
        );
        if (requestId !== listRequestId.current) return;
        setMessages(payload.messages);
        setHasMore(payload.hasMore);
        loadedListKey.current = listQueryKey;
        setSelected((current) => {
          const retained = current && payload.messages.some((message) => message.id === current.id);
          return retained ? current : (payload.messages[0] ?? null);
        });
        setSelectedId((current) => payload.messages.some((message) => message.id === current)
          ? current
          : (payload.messages[0]?.id ?? ""));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          notify(error instanceof Error ? error.message : "无法读取邮件列表");
        }
      } finally {
        if (requestId === listRequestId.current) setListLoading(false);
      }
    }, query.trim() ? 250 : 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [accountFilter, apiConnected, filter, listQueryKey, loading, notify, pageSize, query]);

  useEffect(() => {
    if (!apiConnected || loading) return;
    const controller = new AbortController();
    let checking = false;
    const checkForNewMail = async () => {
      if (checking || controller.signal.aborted) return;
      checking = true;
      const requestId = listRequestId.current;
      try {
        const state = await apiRequest<{ revision: string }>("/api/v1/mail-state", {
          signal: controller.signal,
        });
        if (state.revision === mailRevision.current) return;
        const params = new URLSearchParams({ limit: String(pageSize) });
        if (accountFilter !== "all") params.set("account", accountFilter);
        if (filter !== "all") params.set("filter", filter);
        if (query.trim()) params.set("q", query.trim());
        const [messagePayload, accountPayload] = await Promise.all([
          apiRequest<{ messages: MailMessage[]; hasMore: boolean }>(`/api/v1/messages?${params}`, {
            signal: controller.signal,
          }),
          apiRequest<{ accounts: MailAccount[] }>("/api/v1/accounts", { signal: controller.signal }),
        ]);
        if (requestId !== listRequestId.current) return;
        mailRevision.current = state.revision;
        setMessages(messagePayload.messages);
        setHasMore(messagePayload.hasMore);
        loadedListKey.current = listQueryKey;
        setData((current) => ({ ...current, accounts: accountPayload.accounts, revision: state.revision }));
        setSelected((current) => {
          const retained = current && messagePayload.messages.some((message) => message.id === current.id);
          return retained ? current : (messagePayload.messages[0] ?? null);
        });
        setSelectedId((current) => messagePayload.messages.some((message) => message.id === current)
          ? current
          : (messagePayload.messages[0]?.id ?? ""));
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Automatic mailbox refresh failed", error);
        }
      } finally {
        checking = false;
      }
    };
    const timer = window.setInterval(() => void checkForNewMail(), 15_000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [accountFilter, apiConnected, filter, listQueryKey, loading, pageSize, query]);

  const accountMap = useMemo(() => new Map(data.accounts.map((account) => [account.id, account])), [data.accounts]);
  const memberMap = useMemo(() => new Map(data.teamMembers.map((member) => [member.id, member])), [data.teamMembers]);
  const visibleMessages = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("zh-CN");
    return messages.filter((message) => {
      if (filter === "archived" ? !message.isArchived : message.isArchived) return false;
      if (accountFilter !== "all" && message.accountId !== accountFilter) return false;
      if (filter === "unread" && message.isRead) return false;
      if (filter === "starred" && !message.isStarred) return false;
      if (filter === "snoozed" && !message.isSnoozed) return false;
      if (filter === "assigned" && !message.ownerId) return false;
      if (!normalized) return true;
      return [message.senderName, message.senderEmail, message.subject, message.preview, message.bodyText]
        .some((value) => value?.toLocaleLowerCase("zh-CN").includes(normalized));
    });
  }, [accountFilter, filter, messages, query]);

  const unreadCount = messages.filter((message) => !message.isRead && !message.isArchived).length;
  const assignedCount = messages.filter((message) => message.ownerId && !message.isArchived).length;
  const assignmentEnabled = data.features?.assignment ?? false;
  const isAdmin = data.user.role === "admin";

  const loadMoreMessages = useCallback(async () => {
    if (!hasMore || loadingMore || loadedListKey.current !== listQueryKey) return;
    const requestId = listRequestId.current;
    setLoadingMore(true);
    const params = new URLSearchParams({ limit: String(pageSize), offset: String(messages.length) });
    if (accountFilter !== "all") params.set("account", accountFilter);
    if (filter !== "all") params.set("filter", filter);
    if (query.trim()) params.set("q", query.trim());
    try {
      const payload = await apiRequest<{ messages: MailMessage[]; hasMore: boolean }>(`/api/v1/messages?${params}`);
      if (requestId !== listRequestId.current) return;
      setMessages((current) => {
        const existing = new Set(current.map((message) => message.id));
        return [...current, ...payload.messages.filter((message) => !existing.has(message.id))];
      });
      setHasMore(payload.hasMore);
    } catch (error) {
      notify(error instanceof Error ? error.message : "无法加载更早的邮件");
    } finally {
      setLoadingMore(false);
    }
  }, [accountFilter, filter, hasMore, listQueryKey, loadingMore, messages.length, notify, pageSize, query]);

  useEffect(() => {
    if (
      filter !== "archived"
      || listBusy
      || loadingMore
      || !hasMore
      || loadedListKey.current !== listQueryKey
    ) return;
    const root = messageListRef.current;
    const target = archiveLoadMoreRef.current;
    if (!root || !target) return;

    const observer = new IntersectionObserver((entries) => {
      if (entries[0]?.isIntersecting) void loadMoreMessages();
    }, {
      root,
      rootMargin: "0px 0px 320px 0px",
      threshold: 0.01,
    });
    observer.observe(target);
    return () => observer.disconnect();
  }, [filter, hasMore, listBusy, listQueryKey, loadMoreMessages, loadingMore]);

  const refreshMail = useCallback(async () => {
    if (!data.accounts.length || syncingMail) return;
    const currentAccountFilter = accountFilter;
    const targets = currentAccountFilter === "all"
      ? data.accounts
      : data.accounts.filter((account) => account.id === currentAccountFilter);
    setSyncingMail(true);
    try {
      const results = await Promise.all(targets.map(async (account) => {
        try {
          const result = await apiRequest<{ imported: number }>(`/api/v1/accounts/${encodeURIComponent(account.id)}/sync`, {
            method: "POST",
          });
          return { ok: true, imported: result.imported };
        } catch (error) {
          return { ok: false, imported: 0, error };
        }
      }));
      const imported = results.reduce((total, result) => total + result.imported, 0);
      const failures = results.filter((result) => !result.ok);
      await loadBootstrap();
      if (currentAccountFilter !== "all") setAccountFilter(currentAccountFilter);
      if (failures.length) {
        const firstFailure = failures[0];
        if (targets.length === 1 && firstFailure && "error" in firstFailure) {
          notify(firstFailure.error instanceof Error ? firstFailure.error.message : "邮箱同步失败");
        } else {
          notify(`${targets.length - failures.length} 个邮箱同步成功，${failures.length} 个同步失败`);
        }
      } else {
        notify(imported ? `同步完成，读取到 ${imported} 封邮件` : "同步完成，邮箱已是最新状态");
      }
    } finally {
      setSyncingMail(false);
    }
  }, [accountFilter, data.accounts, loadBootstrap, notify, syncingMail]);

  const openMessage = useCallback(async (message: MailMessage) => {
    if (message.id !== selectedId) {
      setReplyOpen(false);
      setReplyDraft("");
      setAiResult(null);
      setAiBusy(null);
    }
    setSelectedId(message.id);
    setSelected((current) => ({ ...(current?.id === message.id ? current : message), isRead: true }));
    setMessages((current) => current.map((item) => item.id === message.id ? { ...item, isRead: true } : item));
    setMobilePane("message");
    if (!apiConnected) return;
    try {
      const payload = await apiRequest<{ message: MailMessage }>(`/api/v1/messages/${encodeURIComponent(message.id)}`);
      setSelected({ ...payload.message, isRead: true });
      if (!message.isRead) {
        apiRequest(`/api/v1/messages/${encodeURIComponent(message.id)}/actions`, {
          method: "POST", body: JSON.stringify({ action: "read", value: true }),
        }).catch(() => null);
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "无法读取邮件");
    }
  }, [apiConnected, notify, selectedId]);

  const runAction = useCallback(async (action: "archive" | "star" | "snooze" | "read", value?: boolean) => {
    if (!selected) return;
    if (action === "archive" && selected.isArchived) return;
    const originalMessage = selected;
    const changes: Partial<MailMessage> = {};
    if (action === "archive") changes.isArchived = true;
    if (action === "star") changes.isStarred = value;
    if (action === "snooze") changes.isSnoozed = value ?? true;
    if (action === "read") changes.isRead = value;
    setSelected((current) => current ? { ...current, ...changes } : current);
    setMessages((current) => current.map((item) => item.id === selected.id ? { ...item, ...changes } : item));
    if (action === "archive") {
      const next = visibleMessages.find((item) => item.id !== selected.id);
      setReplyOpen(false);
      setReplyDraft("");
      setAiResult(null);
      setAiBusy(null);
      setSelected(next ?? null);
      setSelectedId(next?.id ?? "");
      setMobilePane("list");
    } else if (action === "snooze") notify("已放入稍后处理");
    if (!apiConnected) {
      if (action === "archive") {
        setMessages((current) => current.map((item) => item.id === originalMessage.id ? originalMessage : item));
        setSelected(originalMessage);
        setSelectedId(originalMessage.id);
        setMobilePane("message");
      }
      return;
    }
    try {
      const payload = await apiRequest<{ remoteDeleted?: boolean }>(`/api/v1/messages/${encodeURIComponent(selected.id)}/actions`, {
        method: "POST", body: JSON.stringify({ action, value }),
      });
      if (action === "archive") {
        notify(payload.remoteDeleted
          ? "实际邮箱已删除，本地归档已保存"
          : "邮件已保存到本地归档");
      }
    } catch (error) {
      if (action === "archive") {
        setMessages((current) => current.map((item) => item.id === originalMessage.id
          ? { ...originalMessage, isArchived: false }
          : item));
        setSelected({ ...originalMessage, isArchived: false });
        setSelectedId(originalMessage.id);
        setMobilePane("message");
        notify(error instanceof Error ? error.message : "远端删除失败，邮件没有归档");
      } else {
        notify(error instanceof Error ? error.message : "操作未同步");
      }
    }
  }, [apiConnected, notify, selected, visibleMessages]);

  const assign = async (ownerId: string) => {
    if (!selected) return;
    const nextOwner = ownerId || null;
    setSelected({ ...selected, ownerId: nextOwner });
    setMessages((current) => current.map((item) => item.id === selected.id ? { ...item, ownerId: nextOwner } : item));
    if (!apiConnected) return;
    try {
      await apiRequest(`/api/v1/messages/${encodeURIComponent(selected.id)}/assignment`, {
        method: "POST", body: JSON.stringify({ ownerId: nextOwner }),
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : "负责人未同步");
    }
  };

  const addNote = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !noteDraft.trim()) return;
    const optimistic = { id: `note_${Date.now()}`, messageId: selected.id, authorName: data.user.name, body: noteDraft.trim(), createdAt: new Date().toISOString() };
    setSelected({ ...selected, notes: [optimistic, ...(selected.notes ?? [])] });
    setNoteDraft("");
    try {
      const payload = await apiRequest<{ message: MailMessage }>(`/api/v1/messages/${encodeURIComponent(selected.id)}/notes`, {
        method: "POST", body: JSON.stringify({ body: optimistic.body }),
      });
      setSelected(payload.message);
      notify("内部备注已保存");
    } catch (error) {
      notify(error instanceof Error ? error.message : "备注保存失败");
    }
  };

  const sendReply = async (event: FormEvent) => {
    event.preventDefault();
    if (!selected || !replyDraft.trim()) return;
    setSending(true);
    try {
      await apiRequest(`/api/v1/messages/${encodeURIComponent(selected.id)}/reply`, {
        method: "POST", body: JSON.stringify({ body: replyDraft.trim() }),
      });
      setReplyDraft("");
      setReplyOpen(false);
      notify("回复已进入发送队列");
    } catch (error) {
      notify(error instanceof Error ? error.message : "回复发送失败");
    } finally {
      setSending(false);
    }
  };

  const runAi = async (action: AiAction) => {
    if (!selected || aiBusy) return;
    if (!data.ai.configured) {
      notify("请先在设置中配置 AI 服务");
      openSettings("ai");
      return;
    }
    setAiBusy(action);
    aiRequestMessageId.current = selected.id;
    try {
      const payload = await apiRequest<{ result: AiResult }>(
        `/api/v1/messages/${encodeURIComponent(selected.id)}/ai`,
        {
          method: "POST",
          body: JSON.stringify({
            action,
            ...(action === "translate" ? { targetLanguage: translationLanguage } : {}),
          }),
        },
      );
      if (aiRequestMessageId.current === selected.id) {
        setAiResult({ ...payload.result, messageId: selected.id });
      }
    } catch (error) {
      notify(error instanceof Error ? error.message : "AI 处理失败");
    } finally {
      if (aiRequestMessageId.current === selected.id) setAiBusy(null);
    }
  };

  const openCompose = useCallback(() => {
    if (!data.accounts.length) {
      notify("请先连接一个发件邮箱");
      setConnectProvider("gmail");
      return;
    }
    setComposeOpen(true);
  }, [data.accounts.length, notify]);

  const openReply = useCallback(() => {
    setReplyOpen(true);
    window.requestAnimationFrame(() => replyRef.current?.focus());
  }, []);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (event.key === "/" && !typing) { event.preventDefault(); searchRef.current?.focus(); }
      if (event.key.toLowerCase() === "c" && !typing) openCompose();
      if (event.key.toLowerCase() === "r" && !typing && selected) { event.preventDefault(); openReply(); }
      if (event.key.toLowerCase() === "e" && !typing && selected && !selected.isArchived) runAction("archive");
      if ((event.key.toLowerCase() === "j" || event.key.toLowerCase() === "k") && !typing && visibleMessages.length) {
        event.preventDefault();
        const currentIndex = Math.max(0, visibleMessages.findIndex((message) => message.id === selectedId));
        const delta = event.key.toLowerCase() === "j" ? 1 : -1;
        const next = visibleMessages[Math.min(visibleMessages.length - 1, Math.max(0, currentIndex + delta))];
        if (next) openMessage(next);
      }
      if (event.key === "Escape") {
        setReplyOpen(false);
        setComposeOpen(false);
        setConnectProvider(null);
        setSettingsOpen(false);
        setUserMenuOpen(false);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openCompose, openMessage, openReply, runAction, selected, selectedId, visibleMessages]);

  const beginConnect = (provider: Provider) => {
    if ((provider === "gmail" || provider === "microsoft") && data.providerAvailability[provider]) {
      window.location.href = `${getApiBase()}/api/v1/oauth/${provider === "gmail" ? "google" : "microsoft"}/start?returnTo=${encodeURIComponent(window.location.origin)}`;
      return;
    }
    setConnectProvider(provider);
  };

  const openSettings = (section: SettingsSection = "accounts") => {
    setUserMenuOpen(false);
    setConnectProvider(null);
    setComposeOpen(false);
    setSettingsSection(section);
    setSettingsOpen(true);
  };

  const openConnectMailbox = () => {
    setUserMenuOpen(false);
    setSettingsOpen(false);
    setComposeOpen(false);
    setConnectProvider("gmail");
  };

  const updateProviderAvailability = (provider: OAuthProviderId, configured: boolean) => {
    const mailboxProvider: Provider = provider === "google" ? "gmail" : "microsoft";
    setData((current) => ({
      ...current,
      providerAvailability: { ...current.providerAvailability, [mailboxProvider]: configured },
    }));
  };

  const updateAssignmentFeature = (enabled: boolean) => {
    setData((current) => ({ ...current, features: { ...current.features, assignment: enabled } }));
    if (!enabled && filter === "assigned") setFilter("all");
  };

  const updateAiSettings = (settings: AiSettingsPayload["settings"]) => {
    const active = settings.providers[settings.activeProvider];
    setData((current) => ({
      ...current,
      ai: {
        configured: settings.configured,
        activeProvider: settings.activeProvider,
        providerLabel: active?.label ?? "",
        model: active?.model ?? "",
      },
    }));
    if (!settings.configured) setAiResult(null);
  };

  const logout = async () => {
    try {
      await apiRequest("/api/v1/auth/logout", { method: "POST" });
    } catch {
      // The local session UI should still close when the API is temporarily unavailable.
    } finally {
      setUserMenuOpen(false);
      setSettingsOpen(false);
      setData(emptyBootstrap);
      setMessages([]);
      setSelected(null);
      setSelectedId("");
      setAiResult(null);
      setAiBusy(null);
      setAuthStatus("unauthenticated");
    }
  };

  if (authStatus !== "authenticated") {
    return (
      <AuthScreen
        status={authStatus}
        onAuthenticated={loadBootstrap}
        onRetry={() => void loadBootstrap()}
      />
    );
  }

  return (
    <main className="mail-app" data-mobile-pane={mobilePane}>
      <header className="app-header">
        <div className="brand-block"><span className="brand-mark"><AppMark size={32} /></span><span>合流</span></div>
        <label className="global-search">
          <Icon name="search" size={17} />
          <span className="sr-only">搜索邮件</span>
          <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索所有邮箱、联系人和邮件" />
          <kbd>/</kbd>
        </label>
        <div className="header-actions">
          <div className="user-menu-wrap" ref={userMenuRef}>
            <button
              className="user-menu-trigger"
              onClick={() => setUserMenuOpen((value) => !value)}
              aria-expanded={userMenuOpen}
              aria-haspopup="menu"
              aria-label="打开用户菜单"
            >
              <span className="user-avatar">{initials(data.user.name)}</span>
              <span className="user-menu-copy"><strong>{data.user.name}</strong><small>{isAdmin ? "管理员 · " : ""}{data.accounts.length} 个邮箱</small></span>
              <Icon name="chevronDown" size={14} className="user-menu-chevron" />
            </button>
            {userMenuOpen ? (
              <div className="user-menu" role="menu">
                <div className="user-menu-profile">
                  <span className="user-menu-profile-avatar">{initials(data.user.name)}</span>
                  <span className="user-menu-profile-copy">
                    <strong>{data.user.name}</strong>
                    <small>{data.user.email}</small>
                  </span>
                  {isAdmin ? <span className="admin-role-badge">管理员</span> : null}
                </div>
                <div className="user-menu-status" aria-label="API 已连接">
                  <span className="user-menu-status-dot" aria-hidden="true" />
                  <span className="user-menu-status-copy">
                    <strong>本地 API</strong>
                    <small>已连接，后台服务运行正常</small>
                  </span>
                  <span className="user-menu-status-label">正常</span>
                </div>
                <div className="user-menu-actions">
                  <button type="button" className="user-menu-action" role="menuitem" onClick={openConnectMailbox}>
                    <span className="user-menu-action-icon"><Icon name="plus" size={17} /></span>
                    <span><strong>连接邮箱</strong><small>添加 Google、Microsoft 或 QQ</small></span>
                  </button>
                  <button type="button" className="user-menu-action" role="menuitem" onClick={() => openSettings("accounts")}>
                    <span className="user-menu-action-icon"><Icon name="settings" size={17} /></span>
                    <span><strong>设置</strong><small>账号、外观、同步与 OAuth</small></span>
                  </button>
                </div>
                <button type="button" className="user-menu-logout" role="menuitem" onClick={logout}>
                  <Icon name="logOut" size={16} />
                  <span>退出登录</span>
                </button>
              </div>
            ) : null}
          </div>
        </div>
      </header>

      {settingsOpen ? (
        <SettingsView
          isAdmin={isAdmin}
          apiConnected={apiConnected}
          initialSection={settingsSection}
          accounts={data.accounts}
          themePreference={themePreference}
          onClose={() => setSettingsOpen(false)}
          onConnectMailbox={openConnectMailbox}
          onAccountUpdated={mergeAccount}
          onThemePreferenceChange={setThemePreference}
          onAvailabilityChange={updateProviderAvailability}
          onAssignmentChange={updateAssignmentFeature}
          onAiSettingsChange={updateAiSettings}
          notify={notify}
        />
      ) : (
      <div className="workspace">
        <nav className="account-rail" aria-label="邮箱导航">
          <button className="compose-button rail-compose" onClick={openCompose} aria-label="写邮件"><Icon name="compose" size={19} /><span className="rail-label">写邮件</span></button>
          <div className="rail-primary">
            <button className={filter === "all" ? "rail-item active" : "rail-item"} onClick={() => { setFilter("all"); setAccountFilter("all"); }}><Icon name="inbox" size={18} /><small>收件箱</small></button>
            <button className={filter === "starred" ? "rail-item active" : "rail-item"} onClick={() => setFilter("starred")}><Icon name={filter === "starred" ? "starFilled" : "star"} size={18} /><small>星标</small></button>
            <button className={filter === "snoozed" ? "rail-item active" : "rail-item"} onClick={() => setFilter("snoozed")}><Icon name="clock" size={18} /><small>稍后</small></button>
            <button className={filter === "archived" ? "rail-item active" : "rail-item"} onClick={() => setFilter("archived")}><Icon name="archive" size={18} /><small>归档</small></button>
            {assignmentEnabled ? <button className={filter === "assigned" ? "rail-item active" : "rail-item"} onClick={() => setFilter("assigned")}><Icon name="userCheck" size={18} /><small>分配</small></button> : null}
          </div>
        </nav>

        <section className="message-list-panel" aria-label="邮件列表">
          <div className="list-heading">
            <div><h1>{filter === "archived" ? (accountFilter === "all" ? "本地归档" : `${accountLabel(accountMap.get(accountFilter))} · 归档`) : accountFilter === "all" ? "统一收件箱" : accountLabel(accountMap.get(accountFilter))}</h1><span>{filter === "archived" && hasMore ? `已加载 ${visibleMessages.length} 封` : `${visibleMessages.length} 封邮件`}</span></div>
            <button className="icon-text-button" disabled={!data.accounts.length || syncingMail} aria-busy={syncingMail} onClick={() => void refreshMail()}><Icon name="refresh" size={14} />{syncingMail ? "同步中" : "刷新"}</button>
          </div>
          {filter === "archived" ? <div className="archive-list-note"><Icon name="archive" size={15} /><span>这些邮件已从实际邮箱删除，正文保存在本机 SQLite 中。</span></div> : <div className="filter-tabs" role="tablist" aria-label="邮件筛选">
            <button role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>重点</button>
            <button role="tab" aria-selected={filter === "unread"} onClick={() => setFilter("unread")}>未读 {unreadCount}</button>
            {assignmentEnabled ? <button role="tab" aria-selected={filter === "assigned"} onClick={() => setFilter("assigned")}>已分配 {assignedCount}</button> : null}
          </div>}
          <div className="message-list" ref={messageListRef} aria-live="polite" aria-busy={listBusy || loadingMore}>
            {listBusy ? Array.from({ length: 5 }).map((_, index) => <div className="message-skeleton" key={index}><i /><b /><span /></div>) : null}
            {!listBusy && !visibleMessages.length ? (
              data.accounts.length ? (
                filter === "archived"
                  ? <div className="empty-list"><span><Icon name="archive" size={22} /></span><h2>还没有本地归档</h2><p>在收件箱中点击“归档”，邮件会从实际邮箱删除并保存在这里。</p></div>
                  : <div className="empty-list"><span><Icon name="checkCircle" size={22} /></span><h2>这里已经处理完了</h2><p>切换筛选条件或搜索其他邮件。</p></div>
              ) : (
                <div className="empty-list first-mailbox-empty">
                  <span><Icon name="plus" size={22} /></span>
                  <h2>连接你的第一个邮箱</h2>
                  <p>这个登录账号目前没有邮箱。连接后，邮件只会显示在当前账号中。</p>
                  <button className="primary-button" onClick={() => openSettings("accounts")}>前往邮箱设置</button>
                </div>
              )
            ) : null}
            {!listBusy && visibleMessages.map((message) => {
              const account = accountMap.get(message.accountId);
              const owner = assignmentEnabled && message.ownerId ? memberMap.get(message.ownerId) : null;
              return (
                <button key={`${listQueryKey}:${message.id}`} className={`message-row ${selectedId === message.id ? "selected" : ""} ${message.isRead ? "" : "unread"}`} onClick={() => openMessage(message)}>
                  <span className="row-avatar">{initials(message.senderName)}</span>
                  <span className="row-copy">
                    <span className="row-top"><strong>{message.senderName}</strong><time>{timeLabel(message.receivedAt)}</time></span>
                    <span className="row-subject">{message.subject}</span>
                    <span className="row-preview">{message.preview}</span>
                    <span className="row-meta"><i>{account?.remark?.trim() ? `${providerName(account.provider)} · ${account.remark}` : accountLabel(account)}</i>{owner ? <i>{owner.name}负责</i> : null}{message.hasAttachments ? <i>附件</i> : null}</span>
                  </span>
                  <span className={`row-star ${message.isStarred ? "is-starred" : ""}`} aria-hidden="true"><Icon name={message.isStarred ? "starFilled" : "star"} size={16} /></span>
                </button>
              );
            })}
            {!listBusy && hasMore ? (
              <button
                className={`load-more-button ${filter === "archived" ? "archive-load-more" : ""}`}
                disabled={loadingMore}
                onClick={() => void loadMoreMessages()}
                ref={filter === "archived" ? archiveLoadMoreRef : undefined}
              >
                {loadingMore ? "正在加载…" : filter === "archived" ? "继续加载归档邮件" : "加载更早的邮件"}
              </button>
            ) : null}
          </div>
        </section>

        <section className="reading-workspace" aria-label="邮件阅读区">
          {selected ? (
            <>
              <div className="message-toolbar">
                <button className="mobile-back" onClick={() => setMobilePane("list")}><Icon name="arrowLeft" size={15} />返回</button>
                {selected.isArchived
                  ? <span className="local-archive-state"><Icon name="archive" size={15} />已保存到本地归档</span>
                  : <button onClick={() => runAction("archive")}><Icon name="archive" size={15} />归档 <kbd>E</kbd></button>}
                <button onClick={() => runAction("snooze", !selected.isSnoozed)}><Icon name="clock" size={15} />{selected.isSnoozed ? "取消稍后" : "稍后处理"}</button>
                <button onClick={() => runAction("read", !selected.isRead)}><Icon name={selected.isRead ? "mail" : "mailOpen"} size={15} />{selected.isRead ? "设为未读" : "设为已读"}</button>
                <span className="toolbar-spacer" />
                <button className={selected.isStarred ? "starred" : ""} onClick={() => runAction("star", !selected.isStarred)}><Icon name={selected.isStarred ? "starFilled" : "star"} size={15} />{selected.isStarred ? "已加星" : "加星"}</button>
                <button onClick={() => notify("更多操作即将开放")} aria-label="更多操作"><Icon name="more" size={17} /></button>
              </div>
              <div className="reading-grid" key={selected.id}>
                <article className="message-reader">
                  <header className="message-title">
                    <div className="message-kicker">{selected.labels[0] ?? "邮件"} · {accountLabel(accountMap.get(selected.accountId))}</div>
                    <h2>{selected.subject}</h2>
                    <p>{selected.recipients.length ? `发送给 ${selected.recipients.join("、")}` : "发送给我"} · {fullTimeLabel(selected.receivedAt)}</p>
                  </header>
                  <div className="sender-line">
                    <span className="large-avatar">{initials(selected.senderName)}</span>
                    <span><strong>{selected.senderName}</strong><small>{selected.senderEmail}</small></span>
                    <button onClick={openReply}><Icon name="reply" size={14} />回复</button>
                  </div>
                  <section className="ai-mail-assistant" aria-label="AI 邮件助手">
                    <div className="ai-mail-toolbar">
                      <span className="ai-mail-identity">
                        <i><Icon name="sparkles" size={16} /></i>
                        <span>
                          <strong>AI 助手</strong>
                          <small>{data.ai.configured ? `${data.ai.providerLabel} · ${data.ai.model}` : "尚未配置服务"}</small>
                        </span>
                      </span>
                      {data.ai.configured ? (
                        <span className="ai-mail-actions">
                          <button type="button" disabled={Boolean(aiBusy)} onClick={() => void runAi("summarize")}>
                            <Icon name="sparkles" size={14} />{aiBusy === "summarize" ? "总结中…" : "总结"}
                          </button>
                          <label className="ai-language-select">
                            <span className="sr-only">翻译目标语言</span>
                            <Icon name="languages" size={14} />
                            <select value={translationLanguage} disabled={Boolean(aiBusy)} onChange={(event) => setTranslationLanguage(event.target.value)}>
                              {Object.entries(AI_TRANSLATION_LANGUAGES).map(([value, label]) => <option value={value} key={value}>{label}</option>)}
                            </select>
                          </label>
                          <button type="button" disabled={Boolean(aiBusy)} onClick={() => void runAi("translate")}>
                            {aiBusy === "translate" ? "翻译中…" : "翻译"}
                          </button>
                        </span>
                      ) : (
                        <button type="button" className="ai-configure-button" onClick={() => openSettings("ai")}>配置 AI</button>
                      )}
                    </div>
                    {aiResult?.messageId === selected.id ? (
                      <article className="ai-result-panel" aria-live="polite">
                        <header>
                          <span>
                            <strong>{aiResult.action === "summarize" ? "AI 总结" : `翻译为${aiResult.targetLanguageLabel ?? ""}`}</strong>
                            <small>{aiResult.providerLabel} · {aiResult.model}</small>
                          </span>
                          <button type="button" onClick={() => setAiResult(null)} aria-label="关闭 AI 结果"><Icon name="x" size={15} /></button>
                        </header>
                        <div>{aiResult.content}</div>
                      </article>
                    ) : null}
                  </section>
                  <div className={`mail-body ${selected.bodyHtml ? "has-html" : ""}`}>
                    {selected.bodyHtml
                      ? <EmailHtmlFrame html={selected.bodyHtml} subject={selected.subject} />
                      : selected.bodyText.split(/\n{2,}/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
                    {selected.attachments?.length
                      ? <AttachmentGallery messageId={selected.id} attachments={selected.attachments} />
                      : selected.hasAttachments
                        ? <div className="attachment-notice"><Icon name="download" size={15} /><span>附件尚未保存；如果远端邮件仍存在，请同步一次以补全本地副本。</span></div>
                        : null}
                  </div>
                  {replyOpen ? (
                    <form className="reply-box" onSubmit={sendReply}>
                      <header className="reply-box-header">
                        <label htmlFor="reply">回复 {selected.senderName}</label>
                        <button type="button" className="reply-box-close" onClick={() => setReplyOpen(false)} aria-label="关闭回复框"><Icon name="x" size={16} /></button>
                      </header>
                      <textarea ref={replyRef} id="reply" value={replyDraft} onChange={(event) => setReplyDraft(event.target.value)} placeholder="输入回复内容，按 Esc 可收起" />
                      <div><span>回复将使用 {accountMap.get(selected.accountId)?.email}</span><button type="submit" disabled={sending || !replyDraft.trim()}>{sending ? "发送中" : "发送回复"}</button></div>
                    </form>
                  ) : null}
                </article>
                <aside className="team-context" aria-label="团队协作">
                  {assignmentEnabled ? <section><h3>负责人</h3><label className="select-owner"><span className="context-avatar">{selected.ownerId ? initials(memberMap.get(selected.ownerId)?.name ?? "待") : "待"}</span><select value={selected.ownerId ?? ""} onChange={(event) => assign(event.target.value)}><option value="">待认领</option>{data.teamMembers.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label></section> : null}
                  <section><h3>内部备注</h3><form onSubmit={addNote} className="note-form"><textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="只有团队成员可见" /><button disabled={!noteDraft.trim()}>添加备注</button></form><div className="note-list">{(selected.notes ?? []).map((note) => <article key={note.id}><p>{note.body}</p><small>{note.authorName} · {timeLabel(note.createdAt)}</small></article>)}{!selected.notes?.length ? <p className="muted-copy">还没有内部备注。</p> : null}</div></section>
                  <section><h3>最近活动</h3><div className="activity-list">{(selected.activity ?? []).map((item) => <p key={item.id}><strong>{item.actorName}</strong> {activityLabel(item.action)}</p>)}<p><strong>合流</strong> 从 {accountLabel(accountMap.get(selected.accountId))} 同步此会话</p></div></section>
                </aside>
              </div>
            </>
          ) : (
            <div className="empty-reader">
              <span>{data.accounts.length ? <AppMark size={44} /> : <Icon name="plus" size={24} />}</span>
              <h2>{data.accounts.length ? "选择一封邮件开始阅读" : "这个账号还没有连接邮箱"}</h2>
              <p>{data.accounts.length ? "使用 J 和 K 可以在邮件之间快速切换。" : "你可以为不同登录账号分别连接不同的 Gmail、Microsoft 和 QQ 邮箱。"}</p>
              {!data.accounts.length ? <button className="primary-button" onClick={() => openSettings("accounts")}>前往邮箱设置</button> : null}
            </div>
          )}
        </section>
      </div>
      )}

      {connectProvider ? <ConnectDialog canManageOAuth={isAdmin} provider={connectProvider} availability={data.providerAvailability} onAccountUpdated={mergeAccount} onClose={() => setConnectProvider(null)} onSelect={beginConnect} onOpenSettings={() => openSettings("oauth")} onConnected={loadBootstrap} notify={notify} /> : null}
      {composeOpen ? <ComposeDialog accounts={data.accounts} onClose={() => setComposeOpen(false)} notify={notify} /> : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </main>
  );
}

function SettingsView({ isAdmin, apiConnected, initialSection, accounts, themePreference, onClose, onConnectMailbox, onAccountUpdated, onThemePreferenceChange, onAvailabilityChange, onAssignmentChange, onAiSettingsChange, notify }: {
  isAdmin: boolean;
  apiConnected: boolean;
  initialSection: SettingsSection;
  accounts: MailAccount[];
  themePreference: ThemePreference;
  onClose: () => void;
  onConnectMailbox: () => void;
  onAccountUpdated: (account: MailAccount) => void;
  onThemePreferenceChange: (preference: ThemePreference) => void;
  onAvailabilityChange: (provider: OAuthProviderId, configured: boolean) => void;
  onAssignmentChange: (enabled: boolean) => void;
  onAiSettingsChange: (settings: AiSettingsPayload["settings"]) => void;
  notify: (message: string) => void;
}) {
  const [activeSection, setActiveSection] = useState<SettingsSection>(
    isAdmin || initialSection !== "oauth" ? initialSection : "features",
  );
  const [settings, setSettings] = useState<Record<OAuthProviderId, OAuthProviderSetting> | null>(null);
  const [featureSettings, setFeatureSettings] = useState({ assignment: false });
  const [syncSettings, setSyncSettings] = useState<AutoSyncSettings>({ enabled: true, intervalMinutes: 2 });
  const [syncStatus, setSyncStatus] = useState<AutoSyncStatus | null>(null);
  const [syncIntervals, setSyncIntervals] = useState([1, 2, 5, 10, 15, 30]);
  const [aiSettings, setAiSettings] = useState<AiSettingsPayload["settings"] | null>(null);
  const [aiLanguages, setAiLanguages] = useState<Record<string, string>>(AI_TRANSLATION_LANGUAGES);
  const [selectedAiProvider, setSelectedAiProvider] = useState<AiProviderId>("deepseek");
  const [aiForms, setAiForms] = useState<Record<AiProviderId, { baseUrl: string; model: string; apiKey: string }>>({
    deepseek: { baseUrl: "https://api.deepseek.com", model: "deepseek-v4-flash", apiKey: "" },
    minimax: { baseUrl: "https://api.minimaxi.com/v1", model: "MiniMax-M2.7", apiKey: "" },
    openai: { baseUrl: "https://api.openai.com/v1", model: "gpt-5.6-luna", apiKey: "" },
  });
  const [forms, setForms] = useState<Record<OAuthProviderId, { clientId: string; clientSecret: string; tenant: string }>>({
    google: { clientId: "", clientSecret: "", tenant: "" },
    microsoft: { clientId: "", clientSecret: "", tenant: "common" },
  });
  const [loading, setLoading] = useState(apiConnected);
  const [loadError, setLoadError] = useState("");
  const [savingProvider, setSavingProvider] = useState<OAuthProviderId | null>(null);
  const [savingFeature, setSavingFeature] = useState(false);
  const [savingSync, setSavingSync] = useState(false);
  const [savingAiProvider, setSavingAiProvider] = useState<AiProviderId | null>(null);
  const [removingAiProvider, setRemovingAiProvider] = useState<AiProviderId | null>(null);
  const [accountRemarks, setAccountRemarks] = useState<Record<string, string>>(
    () => Object.fromEntries(accounts.map((account) => [account.id, account.remark ?? ""])),
  );
  const [savingAccountId, setSavingAccountId] = useState<string | null>(null);

  useEffect(() => {
    const timer = window.setTimeout(() => {
      setAccountRemarks(Object.fromEntries(accounts.map((account) => [account.id, account.remark ?? ""])));
    }, 0);
    return () => window.clearTimeout(timer);
  }, [accounts]);

  useEffect(() => {
    if (!apiConnected) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      if (controller.signal.aborted) return;
      setLoading(true);
      setLoadError("");
      void Promise.all([
        isAdmin
          ? apiRequest<OAuthSettingsPayload>("/api/v1/settings/oauth", { signal: controller.signal })
          : Promise.resolve(null),
        apiRequest<FeatureSettingsPayload>("/api/v1/settings/features", { signal: controller.signal }),
        apiRequest<AutoSyncPayload>("/api/v1/settings/sync", { signal: controller.signal }),
        apiRequest<AiSettingsPayload>("/api/v1/settings/ai", { signal: controller.signal }),
      ])
        .then(([oauthPayload, featurePayload, syncPayload, aiPayload]) => {
          setFeatureSettings(featurePayload.features);
          setSyncSettings(syncPayload.settings);
          setSyncStatus(syncPayload.status);
          setSyncIntervals(syncPayload.intervals);
          setAiSettings(aiPayload.settings);
          setAiLanguages(aiPayload.languages);
          setSelectedAiProvider(aiPayload.settings.activeProvider);
          setAiForms(Object.fromEntries(
            (["deepseek", "minimax", "openai"] as AiProviderId[]).map((provider) => [
              provider,
              {
                baseUrl: aiPayload.settings.providers[provider].baseUrl,
                model: aiPayload.settings.providers[provider].model,
                apiKey: "",
              },
            ]),
          ) as Record<AiProviderId, { baseUrl: string; model: string; apiKey: string }>);
          if (oauthPayload) {
            setSettings(oauthPayload.providers);
            setForms({
              google: { clientId: oauthPayload.providers.google.clientId, clientSecret: "", tenant: "" },
              microsoft: { clientId: oauthPayload.providers.microsoft.clientId, clientSecret: "", tenant: oauthPayload.providers.microsoft.tenant || "common" },
            });
          }
        })
        .catch((error) => {
          if (error.name !== "AbortError") setLoadError(error instanceof Error ? error.message : "设置读取失败");
        })
        .finally(() => setLoading(false));
    }, 0);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [apiConnected, isAdmin]);

  useEffect(() => {
    if (!apiConnected || activeSection !== "sync") return;
    const controller = new AbortController();
    const refreshStatus = async () => {
      try {
        const payload = await apiRequest<AutoSyncPayload>("/api/v1/settings/sync", {
          signal: controller.signal,
        });
        setSyncSettings(payload.settings);
        setSyncStatus(payload.status);
        setSyncIntervals(payload.intervals);
      } catch (error) {
        if (!(error instanceof DOMException && error.name === "AbortError")) {
          console.warn("Automatic sync status refresh failed", error);
        }
      }
    };
    const timer = window.setInterval(() => void refreshStatus(), 10_000);
    return () => {
      window.clearInterval(timer);
      controller.abort();
    };
  }, [activeSection, apiConnected]);

  const updateForm = (provider: OAuthProviderId, field: "clientId" | "clientSecret" | "tenant", value: string) => {
    setForms((current) => ({ ...current, [provider]: { ...current[provider], [field]: value } }));
  };

  const updateAiForm = (provider: AiProviderId, field: "baseUrl" | "model" | "apiKey", value: string) => {
    setAiForms((current) => ({ ...current, [provider]: { ...current[provider], [field]: value } }));
  };

  const applyAiPayload = (payload: AiSettingsPayload) => {
    setAiSettings(payload.settings);
    setAiLanguages(payload.languages);
    setSelectedAiProvider(payload.settings.activeProvider);
    setAiForms(() => Object.fromEntries(
      (["deepseek", "minimax", "openai"] as AiProviderId[]).map((provider) => [
        provider,
        {
          baseUrl: payload.settings.providers[provider].baseUrl,
          model: payload.settings.providers[provider].model,
          apiKey: "",
        },
      ]),
    ) as Record<AiProviderId, { baseUrl: string; model: string; apiKey: string }>);
    onAiSettingsChange(payload.settings);
  };

  const saveAiProviderSettings = async (event: FormEvent) => {
    event.preventDefault();
    if (!apiConnected) return notify("请先启动独立 API 服务");
    const provider = selectedAiProvider;
    setSavingAiProvider(provider);
    try {
      const payload = await apiRequest<AiSettingsPayload>("/api/v1/settings/ai", {
        method: "PATCH",
        body: JSON.stringify({
          provider,
          baseUrl: aiForms[provider].baseUrl,
          model: aiForms[provider].model,
          apiKey: aiForms[provider].apiKey,
          makeActive: true,
        }),
      });
      applyAiPayload(payload);
      notify(`${payload.settings.providers[provider].label} 已加密保存并设为当前 AI`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "AI 配置保存失败");
    } finally {
      setSavingAiProvider(null);
    }
  };

  const deleteAiProviderSettings = async (provider: AiProviderId) => {
    if (!apiConnected || removingAiProvider) return;
    const providerLabel = aiSettings?.providers[provider].label ?? "AI";
    if (!window.confirm(`移除 ${providerLabel} 的 API Key 和配置？`)) return;
    setRemovingAiProvider(provider);
    try {
      const payload = await apiRequest<AiSettingsPayload>(`/api/v1/settings/ai/${provider}`, {
        method: "DELETE",
      });
      applyAiPayload(payload);
      setSelectedAiProvider(payload.settings.configured ? payload.settings.activeProvider : provider);
      notify(`${providerLabel} 配置已移除`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "AI 配置移除失败");
    } finally {
      setRemovingAiProvider(null);
    }
  };

  const saveProvider = async (provider: OAuthProviderId, event: FormEvent) => {
    event.preventDefault();
    if (!apiConnected) return notify("请先启动独立 API 服务");
    setSavingProvider(provider);
    try {
      const payload = await apiRequest<{ provider: OAuthProviderSetting }>(`/api/v1/settings/oauth/${provider}`, {
        method: "PATCH",
        body: JSON.stringify({
          clientId: forms[provider].clientId,
          clientSecret: forms[provider].clientSecret,
          ...(provider === "microsoft" ? { tenant: forms.microsoft.tenant } : {}),
        }),
      });
      setSettings((current) => current ? { ...current, [provider]: payload.provider } : current);
      setForms((current) => ({
        ...current,
        [provider]: {
          ...current[provider],
          clientId: payload.provider.clientId,
          clientSecret: "",
          tenant: payload.provider.tenant || current[provider].tenant,
        },
      }));
      onAvailabilityChange(provider, payload.provider.configured);
      notify(`${provider === "google" ? "Google" : "Microsoft"} OAuth 配置已加密保存`);
    } catch (error) {
      notify(error instanceof Error ? error.message : "OAuth 配置保存失败");
    } finally {
      setSavingProvider(null);
    }
  };

  const toggleAssignment = async () => {
    if (!apiConnected || savingFeature) return;
    const nextValue = !featureSettings.assignment;
    setSavingFeature(true);
    try {
      const payload = await apiRequest<FeatureSettingsPayload>("/api/v1/settings/features", {
        method: "PATCH",
        body: JSON.stringify({ assignment: nextValue }),
      });
      setFeatureSettings(payload.features);
      onAssignmentChange(payload.features.assignment);
      notify(payload.features.assignment ? "邮件分配功能已开启" : "邮件分配功能已关闭");
    } catch (error) {
      notify(error instanceof Error ? error.message : "功能设置保存失败");
    } finally {
      setSavingFeature(false);
    }
  };

  const saveSyncSettings = async (nextSettings: AutoSyncSettings) => {
    if (!apiConnected || savingSync) return;
    setSavingSync(true);
    try {
      const payload = await apiRequest<AutoSyncPayload>("/api/v1/settings/sync", {
        method: "PATCH",
        body: JSON.stringify(nextSettings),
      });
      setSyncSettings(payload.settings);
      setSyncStatus(payload.status);
      setSyncIntervals(payload.intervals);
      notify(payload.settings.enabled
        ? `自动同步已开启，每 ${payload.settings.intervalMinutes} 分钟检查 Gmail 和 Microsoft`
        : "自动同步已关闭");
    } catch (error) {
      notify(error instanceof Error ? error.message : "自动同步设置保存失败");
    } finally {
      setSavingSync(false);
    }
  };

  const saveAccountRemark = async (account: MailAccount) => {
    const remark = (accountRemarks[account.id] ?? "").trim();
    if (remark === (account.remark ?? "") || !apiConnected) return;
    setSavingAccountId(account.id);
    try {
      const payload = await apiRequest<{ account: MailAccount }>(`/api/v1/accounts/${encodeURIComponent(account.id)}`, {
        method: "PATCH",
        body: JSON.stringify({ remark }),
      });
      onAccountUpdated(payload.account);
      notify(remark ? `已保存“${remark}”` : "已清除邮箱备注");
    } catch (error) {
      notify(error instanceof Error ? error.message : "邮箱备注保存失败");
    } finally {
      setSavingAccountId(null);
    }
  };

  return (
    <section className="settings-view" aria-labelledby="settings-title">
      <aside className="settings-sidebar">
        <button className="settings-back" onClick={onClose}><Icon name="arrowLeft" size={15} />返回收件箱</button>
        <h1 id="settings-title">设置</h1>
        <nav aria-label="设置分类">
          <button className={activeSection === "accounts" ? "active" : ""} onClick={() => setActiveSection("accounts")}>邮箱账号</button>
          <button className={activeSection === "appearance" ? "active" : ""} onClick={() => setActiveSection("appearance")}>外观</button>
          <button className={activeSection === "features" ? "active" : ""} onClick={() => setActiveSection("features")}>功能偏好</button>
          <button className={activeSection === "sync" ? "active" : ""} onClick={() => setActiveSection("sync")}>自动同步</button>
          <button className={activeSection === "ai" ? "active" : ""} onClick={() => setActiveSection("ai")}>AI 助手</button>
          {isAdmin ? <button className={activeSection === "oauth" ? "active" : ""} onClick={() => setActiveSection("oauth")}>OAuth 应用</button> : null}
        </nav>
      </aside>
      <div className="settings-content" key={activeSection}>
        {activeSection === "accounts" ? (
          <header className="settings-heading">
            <span>账号管理</span>
            <h2>邮箱账号</h2>
            <p>查看当前登录账号连接的所有邮箱、修改备注，或者继续添加 Gmail、Microsoft 和 QQ 邮箱。</p>
          </header>
        ) : activeSection === "appearance" ? (
          <header className="settings-heading">
            <span>界面显示</span>
            <h2>外观</h2>
            <p>选择适合当前环境的配色。跟随系统模式会在操作系统切换明暗主题时自动更新。</p>
          </header>
        ) : activeSection === "features" ? (
          <header className="settings-heading">
            <span>功能偏好</span>
            <h2>工作流功能</h2>
            <p>按你的使用方式精简邮箱工作台。关闭功能只会隐藏相关界面，不会删除已有数据。</p>
          </header>
        ) : activeSection === "sync" ? (
          <header className="settings-heading">
            <span>收信方式</span>
            <h2>自动接收新邮件</h2>
            <p>API 运行时会在后台接收邮件。QQ 使用实时连接，Gmail 和 Microsoft 只按设定间隔检查增量变化，不会重复下载整个收件箱。</p>
          </header>
        ) : activeSection === "ai" ? (
          <header className="settings-heading">
            <span>智能处理</span>
            <h2>AI 助手</h2>
            <p>配置 DeepSeek、MiniMax 或 OpenAI，用于邮件总结和翻译。只有点击相应按钮时，当前邮件正文才会发送给选中的服务；附件不会发送。</p>
          </header>
        ) : (
          <header className="settings-heading">
            <span>管理员设置</span>
            <h2>OAuth 应用配置</h2>
            <p>此处配置会供所有登录账号连接邮箱，只有管理员能够查看和修改。Client Secret 只会发送到本地 API，并使用项目加密密钥保存到 SQLite。</p>
          </header>
        )}

        {!apiConnected ? (
          <div className="settings-notice warning"><strong>API 尚未连接</strong><span>请先在项目目录运行 <code>pnpm dev:all</code>，再回来保存设置。</span></div>
        ) : null}
        {loadError && !["accounts", "appearance"].includes(activeSection) ? <div className="settings-notice error"><strong>无法读取设置</strong><span>{loadError}</span></div> : null}
        {loading && !["accounts", "appearance"].includes(activeSection) ? <div className="settings-loading">正在读取设置…</div> : null}

        {activeSection === "accounts" ? (
          <section className="mailbox-settings-panel" aria-labelledby="connected-mailboxes-title">
            <header>
              <div>
                <h3 id="connected-mailboxes-title">已连接邮箱</h3>
                <p>{accounts.length ? `${accounts.length} 个邮箱正在汇入统一收件箱` : "尚未连接邮箱"}</p>
              </div>
              <button className="primary-button" disabled={!apiConnected} onClick={onConnectMailbox}><Icon name="plus" size={15} />连接邮箱</button>
            </header>
            {accounts.length ? (
              <div className="mailbox-settings-list">
                {accounts.map((account) => {
                  const draft = accountRemarks[account.id] ?? "";
                  const changed = draft.trim() !== (account.remark ?? "");
                  const isSaving = savingAccountId === account.id;
                  return (
                    <article className="mailbox-settings-row" key={account.id}>
                      <span className="mailbox-provider-icon" aria-hidden="true"><ProviderIcon provider={account.provider} size={20} /></span>
                      <div className="mailbox-identity">
                        <strong>{accountLabel(account)}</strong>
                        <span>{account.email}</span>
                        <small>{providerName(account.provider)} · {account.lastSyncedAt ? `上次同步 ${fullTimeLabel(account.lastSyncedAt)}` : "尚未同步"}</small>
                      </div>
                      <label className="mailbox-remark-field">
                        <span>邮箱备注</span>
                        <input
                          value={draft}
                          onChange={(event) => setAccountRemarks((current) => ({ ...current, [account.id]: event.target.value }))}
                          placeholder="例如：主工作、账单、私人"
                          maxLength={40}
                        />
                      </label>
                      <button
                        type="button"
                        className="remark-save-button"
                        disabled={!changed || isSaving || !apiConnected}
                        onClick={() => void saveAccountRemark(account)}
                      >
                        {isSaving ? "保存中" : "保存"}
                      </button>
                      <span className={`mailbox-connection-status ${account.status === "connected" ? "online" : ""}`}>
                        <i />{account.status === "connected" ? "已连接" : account.status === "syncing" ? "同步中" : "需检查"}
                      </span>
                    </article>
                  );
                })}
              </div>
            ) : (
              <div className="mailbox-settings-empty">
                <span><Icon name="mail" size={22} /></span>
                <h3>从第一个邮箱开始</h3>
                <p>连接后，邮件会保存到当前登录账号自己的本地空间。</p>
                <button className="primary-button" disabled={!apiConnected} onClick={onConnectMailbox}>连接第一个邮箱</button>
              </div>
            )}
          </section>
        ) : null}

        {activeSection === "appearance" ? (
          <section className="appearance-settings-panel" aria-labelledby="theme-setting-title">
            <header>
              <h3 id="theme-setting-title">配色模式</h3>
              <p>这个选择保存在当前浏览器中。</p>
            </header>
            <div className="theme-option-list" role="radiogroup" aria-label="配色模式">
              {([
                { value: "system", icon: "monitor", title: "跟随系统", description: "根据系统的浅色或深色设置自动切换" },
                { value: "light", icon: "sun", title: "浅色", description: "始终使用明亮、清晰的默认配色" },
                { value: "dark", icon: "moon", title: "深色", description: "降低夜间环境中的屏幕亮度和视觉刺激" },
              ] as const).map((option) => (
                <button
                  type="button"
                  role="radio"
                  aria-checked={themePreference === option.value}
                  className={themePreference === option.value ? "active" : ""}
                  key={option.value}
                  onClick={() => onThemePreferenceChange(option.value)}
                >
                  <span className="theme-option-icon"><Icon name={option.icon} size={20} /></span>
                  <span className="theme-option-copy"><strong>{option.title}</strong><small>{option.description}</small></span>
                  <i aria-hidden="true" />
                </button>
              ))}
            </div>
          </section>
        ) : null}

        {!loading && activeSection === "features" ? (
          <section className="feature-settings-card" aria-labelledby="assignment-setting-title">
            <span className="feature-setting-icon"><Icon name="userCheck" size={20} /></span>
            <div className="feature-setting-copy">
              <h3 id="assignment-setting-title">邮件分配</h3>
              <p>显示分配筛选、负责人标记和负责人选择。关闭后，已有负责人数据会继续保留。</p>
            </div>
            <button type="button" className={`toggle-switch ${featureSettings.assignment ? "enabled" : ""}`} role="switch" aria-checked={featureSettings.assignment} aria-label="邮件分配功能" disabled={!apiConnected || savingFeature || Boolean(loadError)} onClick={toggleAssignment}>
              <span />
            </button>
          </section>
        ) : null}

        {!loading && activeSection === "sync" ? (
          <section className="sync-settings-panel" aria-labelledby="auto-sync-title">
            <div className={`sync-runtime-status ${syncStatus?.lastError ? "has-error" : ""}`}>
              <i className={syncSettings.enabled && syncStatus?.workerActive ? "online" : ""} aria-hidden="true" />
              <div>
                <strong>
                  {!syncSettings.enabled
                    ? "自动同步已关闭"
                    : syncStatus?.running
                      ? "正在检查新邮件"
                      : syncStatus?.workerActive
                        ? "自动同步正在运行"
                        : "等待 API 自动同步服务"}
                </strong>
                <span>
                  {syncStatus?.lastError
                    ? syncStatus.lastError
                    : `上次成功：${fullTimeLabel(syncStatus?.lastSuccessAt)}`}
                </span>
              </div>
              <span>{syncStatus?.activeAccounts ?? 0} 个邮箱</span>
            </div>

            <div className="sync-setting-row">
              <div>
                <h3 id="auto-sync-title">后台自动同步</h3>
                <p>即使关闭网页，只要本地 API 仍在运行，邮件也会继续写入 SQLite。</p>
              </div>
              <button
                type="button"
                className={`toggle-switch ${syncSettings.enabled ? "enabled" : ""}`}
                role="switch"
                aria-checked={syncSettings.enabled}
                aria-label="后台自动同步"
                disabled={!apiConnected || savingSync || Boolean(loadError)}
                onClick={() => void saveSyncSettings({ ...syncSettings, enabled: !syncSettings.enabled })}
              >
                <span />
              </button>
            </div>

            <label className="sync-interval-row">
              <span><strong>增量检查间隔</strong><small>用于 Gmail、Microsoft，以及 QQ 实时连接中断时的保底检查。</small></span>
              <select
                value={syncSettings.intervalMinutes}
                disabled={!apiConnected || !syncSettings.enabled || savingSync}
                onChange={(event) => void saveSyncSettings({
                  ...syncSettings,
                  intervalMinutes: Number(event.target.value),
                })}
              >
                {syncIntervals.map((minutes) => <option value={minutes} key={minutes}>{minutes} 分钟</option>)}
              </select>
            </label>

            <div className="sync-provider-state">
              <span><ProviderIcon provider="qq" size={18} /></span>
              <div><strong>QQ 邮箱</strong><small>IMAP 实时监听，断线后自动重连</small></div>
              <i>{!syncSettings.enabled ? "已暂停" : syncStatus?.idleConnections ? `${syncStatus.idleConnections} 个实时连接` : "正在连接"}</i>
            </div>
            <div className="sync-provider-state">
              <span className="provider-pair"><ProviderIcon provider="gmail" size={17} /><ProviderIcon provider="microsoft" size={17} /></span>
              <div><strong>Gmail 与 Microsoft</strong><small>只获取上次同步之后的新增变化</small></div>
              <i>{syncSettings.enabled ? `每 ${syncSettings.intervalMinutes} 分钟` : "已暂停"}</i>
            </div>
          </section>
        ) : null}

        {!loading && activeSection === "ai" && aiSettings ? (
          <section className="ai-settings-panel" aria-labelledby="ai-provider-title">
            <div className="ai-provider-tabs" role="tablist" aria-label="AI 服务商">
              {(["deepseek", "minimax", "openai"] as AiProviderId[]).map((provider) => {
                const current = aiSettings.providers[provider];
                return (
                  <button
                    type="button"
                    role="tab"
                    aria-selected={selectedAiProvider === provider}
                    className={selectedAiProvider === provider ? "active" : ""}
                    key={provider}
                    onClick={() => setSelectedAiProvider(provider)}
                  >
                    <span className="ai-provider-tab-copy">
                      <strong>{current.label}</strong>
                      <small>{current.configured ? (current.active ? "当前使用" : "已配置") : "未配置"}</small>
                    </span>
                    <i className={current.configured ? "configured" : ""} aria-hidden="true" />
                  </button>
                );
              })}
            </div>

            {(() => {
              const current = aiSettings.providers[selectedAiProvider];
              const form = aiForms[selectedAiProvider];
              return (
                <form className="ai-provider-form" key={selectedAiProvider} onSubmit={saveAiProviderSettings}>
                  <header>
                    <span className="ai-provider-mark"><Icon name="sparkles" size={19} /></span>
                    <div>
                      <h3 id="ai-provider-title">{current.label}</h3>
                      <p>{current.active ? "当前邮件总结和翻译正在使用此服务" : current.configured ? "配置已保存；再次保存可切换为当前服务" : "填写 API Key 后即可使用"}</p>
                    </div>
                    <span className={`ai-setting-status ${current.active ? "active" : current.configured ? "configured" : ""}`}>
                      <i />{current.active ? "当前使用" : current.configured ? "已配置" : "未配置"}
                    </span>
                  </header>
                  <div className="ai-form-grid">
                    <label>
                      <span>API 地址</span>
                      <input
                        type="url"
                        value={form.baseUrl}
                        onChange={(event) => updateAiForm(selectedAiProvider, "baseUrl", event.target.value)}
                        autoComplete="url"
                        required
                        disabled={!apiConnected}
                      />
                      <small>兼容 OpenAI Chat Completions 的基础地址；无需填写 /chat/completions。</small>
                    </label>
                    <label>
                      <span>模型名称</span>
                      <input
                        type="text"
                        value={form.model}
                        onChange={(event) => updateAiForm(selectedAiProvider, "model", event.target.value)}
                        autoComplete="off"
                        required
                        maxLength={128}
                        disabled={!apiConnected}
                      />
                    </label>
                    <label className="ai-key-field">
                      <span>API Key</span>
                      <input
                        type="password"
                        value={form.apiKey}
                        onChange={(event) => updateAiForm(selectedAiProvider, "apiKey", event.target.value)}
                        placeholder={current.hasApiKey ? "已加密保存；留空则保持不变" : "首次配置时必须填写"}
                        autoComplete="new-password"
                        required={!current.hasApiKey}
                        disabled={!apiConnected}
                      />
                      <small>密钥只发送到本地 API，并使用项目加密密钥保存到当前用户的 SQLite 配置中；保存后不会回传浏览器。</small>
                    </label>
                  </div>
                  <footer>
                    <span>
                      <Icon name="languages" size={15} />
                      总结固定输出简体中文；翻译支持 {Object.values(aiLanguages).join("、")}。
                    </span>
                    <span className="ai-form-actions">
                      {current.configured ? (
                        <button
                          type="button"
                          className="danger-text-button"
                          disabled={!apiConnected || removingAiProvider === selectedAiProvider}
                          onClick={() => void deleteAiProviderSettings(selectedAiProvider)}
                        >
                          {removingAiProvider === selectedAiProvider ? "移除中" : "移除配置"}
                        </button>
                      ) : null}
                      <button className="primary-button" disabled={!apiConnected || savingAiProvider === selectedAiProvider}>
                        {savingAiProvider === selectedAiProvider ? "保存中" : current.configured && !current.active ? "保存并切换" : "保存配置"}
                      </button>
                    </span>
                  </footer>
                </form>
              );
            })()}

            <div className="ai-privacy-note">
              <Icon name="mail" size={17} />
              <span><strong>发送范围</strong><small>只有当前邮件的主题、发件人和正文会发送给 AI 服务。附件、邮箱密码、OAuth 令牌和其他邮件不会发送。</small></span>
            </div>
          </section>
        ) : null}

        {!loading && isAdmin && activeSection === "oauth" ? (["google", "microsoft"] as OAuthProviderId[]).map((provider) => {
          const current = settings?.[provider];
          const providerTitle = provider === "google" ? "Google Gmail" : "Microsoft Outlook";
          const statusText = current?.configured ? "已配置" : "未配置";
          const sourceText = current?.source === "database" ? "SQLite 加密配置" : current?.source === "environment" ? "环境变量配置" : "等待配置";
          return (
            <form className="oauth-settings-card" key={provider} onSubmit={(event) => saveProvider(provider, event)}>
              <header>
                <span className={`oauth-provider-mark ${provider}`}><ProviderIcon provider={provider === "google" ? "gmail" : "microsoft"} size={20} /></span>
                <div><h3>{providerTitle}</h3><p>{sourceText}</p></div>
                <span className={`oauth-status ${current?.configured ? "configured" : ""}`}><i />{statusText}</span>
              </header>
              <div className="oauth-fields">
                <label>
                  <span>Client ID</span>
                  <input type="text" value={forms[provider].clientId} onChange={(event) => updateForm(provider, "clientId", event.target.value)} placeholder={provider === "google" ? "xxxx.apps.googleusercontent.com" : "应用程序（客户端）ID"} autoComplete="off" required disabled={!apiConnected} />
                </label>
                <label>
                  <span>Client Secret</span>
                  <input type="password" value={forms[provider].clientSecret} onChange={(event) => updateForm(provider, "clientSecret", event.target.value)} placeholder={current?.hasClientSecret ? "已保存；留空则保持不变" : "首次配置时必须填写"} autoComplete="new-password" required={!current?.hasClientSecret} disabled={!apiConnected} />
                  <small>出于安全原因，已保存的密钥不会显示或传回浏览器。</small>
                </label>
                {provider === "microsoft" ? (
                  <label>
                    <span>Tenant</span>
                    <input type="text" value={forms.microsoft.tenant} onChange={(event) => updateForm("microsoft", "tenant", event.target.value)} placeholder="common" autoComplete="off" disabled={!apiConnected} />
                    <small>个人与组织账号可使用 common；也可以填写目录（租户）ID。</small>
                  </label>
                ) : null}
                <div className="callback-field">
                  <span>授权回调地址</span>
                  <code>{current?.redirectUri || (provider === "google" ? `${getApiBase()}/api/v1/oauth/google/callback` : `${getApiBase()}/api/v1/oauth/microsoft/callback`)}</code>
                  <small>请将此地址原样添加到 OAuth 应用的 Redirect URI 中。</small>
                </div>
              </div>
              <footer><span>保存后立即生效，无需重启 API。</span><button className="primary-button" disabled={!apiConnected || savingProvider === provider}>{savingProvider === provider ? "保存中" : "保存配置"}</button></footer>
            </form>
          );
        }) : null}

        {isAdmin && activeSection === "oauth" ? <div className="settings-security-note">
          <strong>部署提醒</strong>
          <p>本地使用可以保留当前回调地址。若将网页部署到公网，请使用 HTTPS，并同步修改 Google Cloud 与 Microsoft Entra 中登记的回调地址。</p>
        </div> : null}
      </div>
    </section>
  );
}

function ConnectDialog({ canManageOAuth, provider, availability, onAccountUpdated, onClose, onSelect, onOpenSettings, onConnected, notify }: {
  canManageOAuth: boolean;
  provider: Provider;
  availability: Record<Provider, boolean>;
  onAccountUpdated: (account: MailAccount) => void;
  onClose: () => void;
  onSelect: (provider: Provider) => void;
  onOpenSettings: () => void;
  onConnected: () => Promise<void>;
  notify: (message: string) => void;
}) {
  const [current, setCurrent] = useState<Provider>(provider);
  const [email, setEmail] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [newRemark, setNewRemark] = useState("");
  const [busy, setBusy] = useState(false);
  const { closing, requestClose } = useAnimatedDismiss(onClose);

  const submitQQ = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      const payload = await apiRequest<{ account: MailAccount; imported: number }>("/api/v1/accounts/qq", {
        method: "POST",
        body: JSON.stringify({ email, authCode, remark: newRemark.trim() }),
      });
      onAccountUpdated(payload.account);
      notify(payload.imported ? `QQ 邮箱连接成功，已读取 ${payload.imported} 封最近邮件` : "QQ 邮箱连接成功，当前收件箱没有可同步邮件");
      requestClose();
      await onConnected();
    } catch (error) {
      notify(error instanceof Error ? error.message : "QQ 邮箱连接失败");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className={`modal-backdrop ${closing ? "is-closing" : ""}`} role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) requestClose(); }}>
      <div className="modal" role="dialog" aria-modal="true" aria-labelledby="connect-title">
        <button className="modal-close" onClick={requestClose} aria-label="关闭"><Icon name="x" size={17} /></button>
        <h2 id="connect-title">连接邮箱</h2>
        <p>邮件凭据只发送到独立后端。OAuth 令牌和 QQ 授权码会加密保存。</p>
        <div className="provider-tabs">
          {(["gmail", "microsoft", "qq"] as Provider[]).map((item) => (
            <button type="button" key={item} className={current === item ? "active" : ""} onClick={() => setCurrent(item)}>
              <span><ProviderIcon provider={item} size={20} /></span>{item === "gmail" ? "Google" : item === "microsoft" ? "Microsoft" : "QQ 邮箱"}
            </button>
          ))}
        </div>

        {current === "qq" ? (
          <form className="connect-form" key={current} onSubmit={submitQQ}>
            <label>QQ 邮箱地址<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="123456@qq.com" required /></label>
            <label>邮箱备注（选填）<input type="text" value={newRemark} onChange={(event) => setNewRemark(event.target.value)} placeholder="例如：私人邮箱" maxLength={40} /></label>
            <label>客户端授权码<input type="password" value={authCode} onChange={(event) => setAuthCode(event.target.value)} placeholder="不是 QQ 登录密码" required /></label>
            <p className="form-help">请先在 QQ 邮箱网页设置中开启 IMAP/SMTP，并生成客户端授权码。</p>
            <button className="primary-button" disabled={busy}>{busy ? "验证中" : "验证并连接"}</button>
          </form>
        ) : (
          <div className="oauth-connect" key={current}>
            <div className="oauth-symbol"><ProviderIcon provider={current} size={26} /></div>
            <h3>使用 {current === "gmail" ? "Google" : "Microsoft"} OAuth 安全连接</h3>
            <p>{availability[current] ? "授权完成后，可在设置的“邮箱账号”中修改备注。" : canManageOAuth ? "请先在管理员设置中填写 Client ID 和 Client Secret。" : "管理员尚未配置这个邮箱服务，请联系管理员后再试。"}</p>
            <button className="primary-button" disabled={!availability[current] && !canManageOAuth} onClick={() => availability[current] ? onSelect(current) : onOpenSettings()}>{availability[current] ? "继续授权" : canManageOAuth ? "前往 OAuth 设置" : "等待管理员配置"}</button>
          </div>
        )}
      </div>
    </div>
  );
}

function ComposeDialog({ accounts, onClose, notify }: { accounts: BootstrapData["accounts"]; onClose: () => void; notify: (message: string) => void }) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const { closing, requestClose } = useAnimatedDismiss(onClose);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      await apiRequest("/api/v1/messages/send", { method: "POST", body: JSON.stringify({ accountId, to: to.split(/[,;，；]/).map((item) => item.trim()).filter(Boolean), subject, body }) });
      notify("邮件已进入发送队列");
      requestClose();
    } catch (error) {
      notify(error instanceof Error ? error.message : "邮件发送失败");
    } finally { setBusy(false); }
  };
  return <div className={`modal-backdrop compose-backdrop ${closing ? "is-closing" : ""}`} role="presentation"><form className="compose-modal" role="dialog" aria-modal="true" aria-labelledby="compose-title" onSubmit={submit}><header><h2 id="compose-title">新邮件</h2><button type="button" onClick={requestClose} aria-label="关闭"><Icon name="x" size={17} /></button></header><label>发件账号<select value={accountId} onChange={(event) => setAccountId(event.target.value)}>{accounts.map((account) => <option value={account.id} key={account.id}>{accountLabel(account)} · {account.email}</option>)}</select></label><label>收件人<input type="text" value={to} onChange={(event) => setTo(event.target.value)} placeholder="name@example.com" required /></label><label>主题<input type="text" value={subject} onChange={(event) => setSubject(event.target.value)} required /></label><textarea className="compose-body" value={body} onChange={(event) => setBody(event.target.value)} placeholder="输入邮件正文" required /><footer><span>通过独立 API 发送</span><button className="primary-button" disabled={busy}>{busy ? "发送中" : "发送邮件"}</button></footer></form></div>;
}
