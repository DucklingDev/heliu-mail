"use client";

import { FormEvent, useState } from "react";
import { apiRequest } from "./api";

type AuthStatus = "checking" | "unauthenticated" | "unavailable";

export function AuthScreen({
  status,
  onAuthenticated,
  onRetry,
}: {
  status: AuthStatus;
  onAuthenticated: () => Promise<void>;
  onRetry: () => void;
}) {
  const [mode, setMode] = useState<"login" | "register">("login");
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      await apiRequest(`/api/v1/auth/${mode}`, {
        method: "POST",
        body: JSON.stringify({ name, email, password }),
      });
      await onAuthenticated();
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "登录失败，请重试");
    } finally {
      setBusy(false);
    }
  };

  return (
    <main className="auth-page">
      <section className="auth-intro" aria-label="合流简介">
        <div className="auth-brand">
          <span className="auth-brand-mark">合</span>
          <span>合流</span>
        </div>
        <div className="auth-intro-copy">
          <p className="auth-product-line">统一邮箱工作台</p>
          <h1>每个登录账号，管理自己的邮箱集合。</h1>
          <p>将多个 Gmail、Microsoft 和 QQ 邮箱归入同一个合流账号。切换登录账号时，邮箱、邮件与备注完全分开。</p>
        </div>
        <div className="auth-provider-list" aria-label="支持的邮箱服务">
          <span><b>G</b>Google</span>
          <span><b>M</b>Microsoft</span>
          <span><b>Q</b>QQ 邮箱</span>
        </div>
      </section>

      <section className="auth-form-side">
        <div className="auth-form-wrap">
          {status === "checking" ? (
            <div className="auth-status" role="status">
              <span className="auth-status-mark">合</span>
              <h2>正在检查登录状态</h2>
              <p>马上进入你的统一收件箱。</p>
              <div className="auth-progress"><span /></div>
            </div>
          ) : null}

          {status === "unavailable" ? (
            <div className="auth-status auth-error-state">
              <span className="auth-status-mark">!</span>
              <h2>暂时无法连接后端</h2>
              <p>请确认 API 服务正在运行，然后重新连接。</p>
              <button className="primary-button auth-retry" onClick={onRetry}>重新连接</button>
            </div>
          ) : null}

          {status === "unauthenticated" ? (
            <>
              <header className="auth-form-header" key={`header-${mode}`}>
                <p>{mode === "login" ? "欢迎回来" : "开始使用合流"}</p>
                <h2>{mode === "login" ? "登录你的账号" : "创建本地账号"}</h2>
                <span>{mode === "login" ? "登录后只会显示归属于这个账号的邮箱。" : "账号数据保存在你自己的 SQLite 数据库中。"}</span>
              </header>

              <div className="auth-tabs" role="tablist" aria-label="登录方式">
                <button role="tab" aria-selected={mode === "login"} onClick={() => { setMode("login"); setError(""); }}>登录</button>
                <button role="tab" aria-selected={mode === "register"} onClick={() => { setMode("register"); setError(""); }}>创建账号</button>
              </div>

              <form className="auth-form" key={`form-${mode}`} onSubmit={submit}>
                {mode === "register" ? (
                  <label>
                    昵称
                    <input
                      type="text"
                      value={name}
                      onChange={(event) => setName(event.target.value)}
                      autoComplete="name"
                      placeholder="例如：Tales"
                      maxLength={40}
                      required
                    />
                  </label>
                ) : null}
                <label>
                  登录邮箱
                  <input
                    type="email"
                    value={email}
                    onChange={(event) => setEmail(event.target.value)}
                    autoComplete="email"
                    placeholder="name@example.com"
                    required
                  />
                </label>
                <label>
                  密码
                  <input
                    type="password"
                    value={password}
                    onChange={(event) => setPassword(event.target.value)}
                    autoComplete={mode === "login" ? "current-password" : "new-password"}
                    placeholder={mode === "login" ? "输入密码" : "至少 8 个字符"}
                    minLength={8}
                    required
                  />
                </label>
                {error ? <p className="auth-form-error" role="alert">{error}</p> : null}
                <button className="primary-button auth-submit" disabled={busy}>
                  {busy ? (mode === "login" ? "正在登录…" : "正在创建…") : (mode === "login" ? "登录" : "创建并登录")}
                </button>
              </form>

              <p className="auth-security-note">本地密码经过加盐哈希保存；邮箱 OAuth 令牌和 QQ 授权码仍由后端加密保存。</p>
            </>
          ) : null}
        </div>
      </section>
    </main>
  );
}
