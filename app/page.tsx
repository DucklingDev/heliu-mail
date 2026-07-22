"use client";

import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  fallbackBootstrap,
  type BootstrapData,
  type MailMessage,
  type Provider,
} from "./demo-data";

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL ?? "http://127.0.0.1:8787";

type Filter = "all" | "unread" | "starred" | "snoozed" | "assigned";

async function apiRequest<T>(path: string, options: RequestInit = {}): Promise<T> {
  const response = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: { "content-type": "application/json", ...options.headers },
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(payload.error ?? `请求失败 (${response.status})`);
  return payload as T;
}

function initials(name: string) {
  return name.trim().slice(0, 1).toUpperCase() || "邮";
}

function timeLabel(value: string) {
  const date = new Date(value);
  const now = new Date("2026-07-23T12:00:00+08:00");
  const sameDay = date.toDateString() === now.toDateString();
  if (sameDay) return new Intl.DateTimeFormat("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false }).format(date);
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return "昨天";
  return new Intl.DateTimeFormat("zh-CN", { month: "numeric", day: "numeric" }).format(date);
}

function providerLabel(provider: Provider) {
  if (provider === "gmail") return "G";
  if (provider === "microsoft") return "M";
  return "Q";
}

function activityLabel(action: string) {
  return ({ assigned: "接手了这封邮件", unassigned: "取消了负责人", noted: "添加了内部备注", archive: "归档了邮件", read: "更新了已读状态", star: "更新了星标" } as Record<string, string>)[action] ?? action;
}

export default function Home() {
  const [data, setData] = useState<BootstrapData>(fallbackBootstrap);
  const [messages, setMessages] = useState<MailMessage[]>(fallbackBootstrap.messages);
  const [selected, setSelected] = useState<MailMessage | null>(fallbackBootstrap.selected);
  const [selectedId, setSelectedId] = useState(fallbackBootstrap.selected?.id ?? fallbackBootstrap.messages[0]?.id ?? "");
  const [filter, setFilter] = useState<Filter>("all");
  const [accountFilter, setAccountFilter] = useState("all");
  const [query, setQuery] = useState("");
  const [loading, setLoading] = useState(true);
  const [apiConnected, setApiConnected] = useState(false);
  const [toast, setToast] = useState("");
  const [connectProvider, setConnectProvider] = useState<Provider | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const [mobilePane, setMobilePane] = useState<"list" | "message">("list");
  const [noteDraft, setNoteDraft] = useState("");
  const [replyDraft, setReplyDraft] = useState("");
  const [sending, setSending] = useState(false);
  const searchRef = useRef<HTMLInputElement>(null);
  const replyRef = useRef<HTMLTextAreaElement>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const notify = useCallback((message: string) => {
    setToast(message);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => setToast(""), 2800);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    apiRequest<BootstrapData>("/api/v1/bootstrap", { signal: controller.signal })
      .then((payload) => {
        setData(payload);
        setMessages(payload.messages);
        setSelected(payload.selected ?? payload.messages[0] ?? null);
        setSelectedId(payload.selected?.id ?? payload.messages[0]?.id ?? "");
        setApiConnected(true);
      })
      .catch((error) => {
        if (error.name !== "AbortError") setApiConnected(false);
      })
      .finally(() => setLoading(false));
    return () => controller.abort();
  }, []);

  useEffect(() => () => {
    if (toastTimer.current) clearTimeout(toastTimer.current);
  }, []);

  const accountMap = useMemo(() => new Map(data.accounts.map((account) => [account.id, account])), [data.accounts]);
  const memberMap = useMemo(() => new Map(data.teamMembers.map((member) => [member.id, member])), [data.teamMembers]);
  const visibleMessages = useMemo(() => {
    const normalized = query.trim().toLocaleLowerCase("zh-CN");
    return messages.filter((message) => {
      if (message.isArchived) return false;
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

  const openMessage = useCallback(async (message: MailMessage) => {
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
  }, [apiConnected, notify]);

  const runAction = useCallback(async (action: "archive" | "star" | "snooze" | "read", value?: boolean) => {
    if (!selected) return;
    const changes: Partial<MailMessage> = {};
    if (action === "archive") changes.isArchived = true;
    if (action === "star") changes.isStarred = value;
    if (action === "snooze") changes.isSnoozed = value ?? true;
    if (action === "read") changes.isRead = value;
    setSelected((current) => current ? { ...current, ...changes } : current);
    setMessages((current) => current.map((item) => item.id === selected.id ? { ...item, ...changes } : item));
    if (action === "archive") {
      notify("邮件已归档");
      const next = visibleMessages.find((item) => item.id !== selected.id);
      setSelected(next ?? null);
      setSelectedId(next?.id ?? "");
      setMobilePane("list");
    } else if (action === "snooze") notify("已放入稍后处理");
    if (!apiConnected) return;
    try {
      await apiRequest(`/api/v1/messages/${encodeURIComponent(selected.id)}/actions`, {
        method: "POST", body: JSON.stringify({ action, value }),
      });
    } catch (error) {
      notify(error instanceof Error ? error.message : "操作未同步");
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
    if (!apiConnected) return notify("演示模式已添加备注");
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
      if (apiConnected) {
        await apiRequest(`/api/v1/messages/${encodeURIComponent(selected.id)}/reply`, {
          method: "POST", body: JSON.stringify({ body: replyDraft.trim() }),
        });
      }
      setReplyDraft("");
      notify(apiConnected ? "回复已进入发送队列" : "演示模式已记录回复");
    } catch (error) {
      notify(error instanceof Error ? error.message : "回复发送失败");
    } finally {
      setSending(false);
    }
  };

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      const typing = ["INPUT", "TEXTAREA", "SELECT"].includes(target.tagName);
      if (event.key === "/" && !typing) { event.preventDefault(); searchRef.current?.focus(); }
      if (event.key.toLowerCase() === "c" && !typing) setComposeOpen(true);
      if (event.key.toLowerCase() === "r" && !typing && selected) { event.preventDefault(); replyRef.current?.focus(); }
      if (event.key.toLowerCase() === "e" && !typing && selected) runAction("archive");
      if ((event.key.toLowerCase() === "j" || event.key.toLowerCase() === "k") && !typing && visibleMessages.length) {
        event.preventDefault();
        const currentIndex = Math.max(0, visibleMessages.findIndex((message) => message.id === selectedId));
        const delta = event.key.toLowerCase() === "j" ? 1 : -1;
        const next = visibleMessages[Math.min(visibleMessages.length - 1, Math.max(0, currentIndex + delta))];
        if (next) openMessage(next);
      }
      if (event.key === "Escape") { setComposeOpen(false); setConnectProvider(null); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openMessage, runAction, selected, selectedId, visibleMessages]);

  const beginConnect = (provider: Provider) => {
    if ((provider === "gmail" || provider === "microsoft") && data.providerAvailability[provider]) {
      window.location.href = `${API_BASE}/api/v1/oauth/${provider === "gmail" ? "google" : "microsoft"}/start?returnTo=${encodeURIComponent(window.location.origin)}`;
      return;
    }
    setConnectProvider(provider);
  };

  return (
    <main className="mail-app" data-mobile-pane={mobilePane}>
      <header className="app-header">
        <div className="brand-block"><span className="brand-mark">合</span><span>合流</span></div>
        <label className="global-search">
          <span aria-hidden="true">⌕</span>
          <span className="sr-only">搜索邮件</span>
          <input ref={searchRef} value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索所有邮箱、联系人和邮件" />
          <kbd>/</kbd>
        </label>
        <div className="header-actions">
          <span className={`connection-state ${apiConnected ? "is-live" : "is-demo"}`}>{apiConnected ? "API 已连接" : "演示模式"}</span>
          <button className="secondary-button connect-button" onClick={() => setConnectProvider("gmail")}>连接邮箱</button>
          <span className="user-avatar" aria-label={data.user.name}>{initials(data.user.name)}</span>
        </div>
      </header>

      <div className="workspace">
        <nav className="account-rail" aria-label="邮箱导航">
          <button className="compose-button rail-compose" onClick={() => setComposeOpen(true)}><span>＋</span><span className="rail-label">写邮件</span></button>
          <div className="rail-primary">
            <button className={filter === "all" ? "rail-item active" : "rail-item"} onClick={() => { setFilter("all"); setAccountFilter("all"); }}><span>收</span><small>收件箱</small></button>
            <button className={filter === "starred" ? "rail-item active" : "rail-item"} onClick={() => setFilter("starred")}><span>☆</span><small>星标</small></button>
            <button className={filter === "snoozed" ? "rail-item active" : "rail-item"} onClick={() => setFilter("snoozed")}><span>稍</span><small>稍后</small></button>
            <button className={filter === "assigned" ? "rail-item active" : "rail-item"} onClick={() => setFilter("assigned")}><span>人</span><small>分配</small></button>
          </div>
          <div className="rail-accounts">
            {data.accounts.map((account) => (
              <button key={account.id} className={accountFilter === account.id ? "account-chip active" : "account-chip"} onClick={() => { setAccountFilter(account.id); setFilter("all"); }} title={`${account.displayName} · ${account.email}`}>
                {providerLabel(account.provider)}<i className={account.status === "connected" ? "online" : "offline"} />
              </button>
            ))}
            <button className="account-chip add-account" onClick={() => setConnectProvider("gmail")} aria-label="连接新邮箱">＋</button>
          </div>
        </nav>

        <section className="message-list-panel" aria-label="邮件列表">
          <div className="list-heading">
            <div><h1>{accountFilter === "all" ? "统一收件箱" : accountMap.get(accountFilter)?.displayName}</h1><span>{visibleMessages.length} 封邮件</span></div>
            <button className="icon-text-button" onClick={() => notify("邮箱已刷新")}>刷新</button>
          </div>
          <div className="filter-tabs" role="tablist" aria-label="邮件筛选">
            <button role="tab" aria-selected={filter === "all"} onClick={() => setFilter("all")}>重点</button>
            <button role="tab" aria-selected={filter === "unread"} onClick={() => setFilter("unread")}>未读 {unreadCount}</button>
            <button role="tab" aria-selected={filter === "assigned"} onClick={() => setFilter("assigned")}>已分配 {assignedCount}</button>
          </div>
          <div className="message-list" aria-live="polite">
            {loading ? Array.from({ length: 5 }).map((_, index) => <div className="message-skeleton" key={index}><i /><b /><span /></div>) : null}
            {!loading && !visibleMessages.length ? (
              <div className="empty-list"><span>✓</span><h2>这里已经处理完了</h2><p>切换筛选条件或搜索其他邮件。</p></div>
            ) : null}
            {!loading && visibleMessages.map((message) => {
              const account = accountMap.get(message.accountId);
              const owner = message.ownerId ? memberMap.get(message.ownerId) : null;
              return (
                <button key={message.id} className={`message-row ${selectedId === message.id ? "selected" : ""} ${message.isRead ? "" : "unread"}`} onClick={() => openMessage(message)}>
                  <span className="row-avatar">{initials(message.senderName)}</span>
                  <span className="row-copy">
                    <span className="row-top"><strong>{message.senderName}</strong><time>{timeLabel(message.receivedAt)}</time></span>
                    <span className="row-subject">{message.subject}</span>
                    <span className="row-preview">{message.preview}</span>
                    <span className="row-meta"><i>{account?.provider === "gmail" ? "Gmail" : account?.provider === "microsoft" ? "Microsoft" : "QQ"}</i>{owner ? <i>{owner.name}负责</i> : null}{message.hasAttachments ? <i>附件</i> : null}</span>
                  </span>
                  <span className={`row-star ${message.isStarred ? "is-starred" : ""}`} aria-hidden="true">☆</span>
                </button>
              );
            })}
          </div>
        </section>

        <section className="reading-workspace" aria-label="邮件阅读区">
          {selected ? (
            <>
              <div className="message-toolbar">
                <button className="mobile-back" onClick={() => setMobilePane("list")}>← 返回</button>
                <button onClick={() => runAction("archive")}>归档 <kbd>E</kbd></button>
                <button onClick={() => runAction("snooze", !selected.isSnoozed)}>{selected.isSnoozed ? "取消稍后" : "稍后处理"}</button>
                <button onClick={() => runAction("read", !selected.isRead)}>{selected.isRead ? "设为未读" : "设为已读"}</button>
                <span className="toolbar-spacer" />
                <button className={selected.isStarred ? "starred" : ""} onClick={() => runAction("star", !selected.isStarred)}>{selected.isStarred ? "★ 已加星" : "☆ 加星"}</button>
                <button onClick={() => notify("更多操作即将开放")}>更多</button>
              </div>
              <div className="reading-grid">
                <article className="message-reader">
                  <header className="message-title">
                    <div className="message-kicker">{selected.labels[0] ?? "邮件"} · {accountMap.get(selected.accountId)?.displayName}</div>
                    <h2>{selected.subject}</h2>
                    <p>{selected.recipients.length ? `发送给 ${selected.recipients.join("、")}` : "发送给我"} · {timeLabel(selected.receivedAt)}</p>
                  </header>
                  <div className="sender-line">
                    <span className="large-avatar">{initials(selected.senderName)}</span>
                    <span><strong>{selected.senderName}</strong><small>{selected.senderEmail}</small></span>
                    <button onClick={() => replyRef.current?.focus()}>回复</button>
                  </div>
                  <div className="mail-body">
                    {selected.bodyText.split(/\n{2,}/).filter(Boolean).map((paragraph, index) => <p key={index}>{paragraph}</p>)}
                    {selected.id === "msg_q3" ? (
                      <dl className="meeting-details"><dt>时间</dt><dd>周五 14:00 至 15:30</dd><dt>地点</dt><dd>线上会议 · 产品讨论室</dd><dt>准备</dt><dd>范围说明、依赖清单、风险与备选方案</dd></dl>
                    ) : null}
                    {selected.hasAttachments ? <div className="attachments"><button><b>PDF</b><span>{selected.subject}.pdf<small>2.8 MB</small></span><i>下载</i></button><button><b>XLS</b><span>相关资料.xlsx<small>184 KB</small></span><i>下载</i></button></div> : null}
                  </div>
                  <form className="reply-box" onSubmit={sendReply}>
                    <label htmlFor="reply">回复 {selected.senderName}</label>
                    <textarea ref={replyRef} id="reply" value={replyDraft} onChange={(event) => setReplyDraft(event.target.value)} placeholder="输入回复内容，按 R 可快速聚焦" />
                    <div><span>回复将使用 {accountMap.get(selected.accountId)?.email}</span><button type="submit" disabled={sending || !replyDraft.trim()}>{sending ? "发送中" : "发送回复"}</button></div>
                  </form>
                </article>
                <aside className="team-context" aria-label="团队协作">
                  <section><h3>负责人</h3><label className="select-owner"><span className="context-avatar">{selected.ownerId ? initials(memberMap.get(selected.ownerId)?.name ?? "待") : "待"}</span><select value={selected.ownerId ?? ""} onChange={(event) => assign(event.target.value)}><option value="">待认领</option>{data.teamMembers.map((member) => <option key={member.id} value={member.id}>{member.name}</option>)}</select></label></section>
                  <section><h3>内部备注</h3><form onSubmit={addNote} className="note-form"><textarea value={noteDraft} onChange={(event) => setNoteDraft(event.target.value)} placeholder="只有团队成员可见" /><button disabled={!noteDraft.trim()}>添加备注</button></form><div className="note-list">{(selected.notes ?? []).map((note) => <article key={note.id}><p>{note.body}</p><small>{note.authorName} · {timeLabel(note.createdAt)}</small></article>)}{!selected.notes?.length ? <p className="muted-copy">还没有内部备注。</p> : null}</div></section>
                  <section><h3>最近活动</h3><div className="activity-list">{(selected.activity ?? []).map((item) => <p key={item.id}><strong>{item.actorName}</strong> {activityLabel(item.action)}</p>)}<p><strong>合流</strong> 从 {accountMap.get(selected.accountId)?.displayName} 同步此会话</p></div></section>
                </aside>
              </div>
            </>
          ) : (
            <div className="empty-reader"><span>合</span><h2>选择一封邮件开始阅读</h2><p>使用 J 和 K 可以在邮件之间快速切换。</p></div>
          )}
        </section>
      </div>

      {connectProvider ? <ConnectDialog provider={connectProvider} availability={data.providerAvailability} onClose={() => setConnectProvider(null)} onSelect={beginConnect} apiConnected={apiConnected} notify={notify} /> : null}
      {composeOpen ? <ComposeDialog accounts={data.accounts} apiConnected={apiConnected} onClose={() => setComposeOpen(false)} notify={notify} /> : null}
      {toast ? <div className="toast" role="status">{toast}</div> : null}
    </main>
  );
}

function ConnectDialog({ provider, availability, onClose, onSelect, apiConnected, notify }: { provider: Provider; availability: Record<Provider, boolean>; onClose: () => void; onSelect: (provider: Provider) => void; apiConnected: boolean; notify: (message: string) => void }) {
  const [current, setCurrent] = useState<Provider>(provider);
  const [email, setEmail] = useState("");
  const [authCode, setAuthCode] = useState("");
  const [busy, setBusy] = useState(false);
  const submitQQ = async (event: FormEvent) => {
    event.preventDefault();
    if (!apiConnected) return notify("请先启动独立 API 服务，再连接真实 QQ 邮箱");
    setBusy(true);
    try {
      await apiRequest("/api/v1/accounts/qq", { method: "POST", body: JSON.stringify({ email, authCode }) });
      notify("QQ 邮箱连接成功，正在同步");
      onClose();
    } catch (error) {
      notify(error instanceof Error ? error.message : "QQ 邮箱连接失败");
    } finally {
      setBusy(false);
    }
  };
  return <div className="modal-backdrop" role="presentation" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><div className="modal" role="dialog" aria-modal="true" aria-labelledby="connect-title"><button className="modal-close" onClick={onClose} aria-label="关闭">×</button><h2 id="connect-title">连接邮箱</h2><p>邮件凭据只发送到独立后端。OAuth 令牌和 QQ 授权码会加密保存。</p><div className="provider-tabs">{(["gmail", "microsoft", "qq"] as Provider[]).map((item) => <button key={item} className={current === item ? "active" : ""} onClick={() => setCurrent(item)}><span>{providerLabel(item)}</span>{item === "gmail" ? "Google" : item === "microsoft" ? "Microsoft" : "QQ 邮箱"}</button>)}</div>{current === "qq" ? <form className="connect-form" onSubmit={submitQQ}><label>QQ 邮箱地址<input type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="123456@qq.com" required /></label><label>客户端授权码<input type="password" value={authCode} onChange={(event) => setAuthCode(event.target.value)} placeholder="不是 QQ 登录密码" required /></label><p className="form-help">请先在 QQ 邮箱网页设置中开启 IMAP/SMTP，并生成客户端授权码。</p><button className="primary-button" disabled={busy}>{busy ? "验证中" : "验证并连接"}</button></form> : <div className="oauth-connect"><div className="oauth-symbol">{providerLabel(current)}</div><h3>使用 {current === "gmail" ? "Google" : "Microsoft"} OAuth 安全连接</h3><p>{availability[current] ? "将在新页面中授权读取、整理和发送邮件。" : "需要先在 API 环境变量中配置客户端 ID 和密钥。"}</p><button className="primary-button" onClick={() => onSelect(current)} disabled={!availability[current]}>{availability[current] ? "继续授权" : "OAuth 尚未配置"}</button></div>}</div></div>;
}

function ComposeDialog({ accounts, apiConnected, onClose, notify }: { accounts: BootstrapData["accounts"]; apiConnected: boolean; onClose: () => void; notify: (message: string) => void }) {
  const [accountId, setAccountId] = useState(accounts[0]?.id ?? "");
  const [to, setTo] = useState("");
  const [subject, setSubject] = useState("");
  const [body, setBody] = useState("");
  const [busy, setBusy] = useState(false);
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    try {
      if (apiConnected) await apiRequest("/api/v1/messages/send", { method: "POST", body: JSON.stringify({ accountId, to: to.split(/[,;，；]/).map((item) => item.trim()).filter(Boolean), subject, body }) });
      notify(apiConnected ? "邮件已进入发送队列" : "演示模式已保存发送动作");
      onClose();
    } catch (error) {
      notify(error instanceof Error ? error.message : "邮件发送失败");
    } finally { setBusy(false); }
  };
  return <div className="modal-backdrop compose-backdrop" role="presentation"><form className="compose-modal" role="dialog" aria-modal="true" aria-labelledby="compose-title" onSubmit={submit}><header><h2 id="compose-title">新邮件</h2><button type="button" onClick={onClose} aria-label="关闭">×</button></header><label>发件账号<select value={accountId} onChange={(event) => setAccountId(event.target.value)}>{accounts.map((account) => <option value={account.id} key={account.id}>{account.displayName} · {account.email}</option>)}</select></label><label>收件人<input type="text" value={to} onChange={(event) => setTo(event.target.value)} placeholder="name@example.com" required /></label><label>主题<input type="text" value={subject} onChange={(event) => setSubject(event.target.value)} required /></label><textarea className="compose-body" value={body} onChange={(event) => setBody(event.target.value)} placeholder="输入邮件正文" required /><footer><span>{apiConnected ? "通过独立 API 发送" : "当前为演示模式"}</span><button className="primary-button" disabled={busy}>{busy ? "发送中" : "发送邮件"}</button></footer></form></div>;
}
