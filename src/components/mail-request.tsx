"use client";

import { useEffect, useState } from "react";
import { AuthField, AuthHeading } from "./auth-fields";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { Button } from "./ui/button";

export function MailRequest({ flow }: { flow?: string }) {
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [wait, setWait] = useState(0);
  const [error, setError] = useState("");
  const back = `/sign-in?mode=password${flow ? `&flow=${flow}` : ""}`;
  useEffect(() => {
    if (!wait) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  async function send() {
    if (busy) return;
    setBusy(true);
    setError("");
    const res = await postIdentity("forgot-password", { email: email.trim(), flow });
    if (res.ok) {
      setSent(true);
      setWait(60);
    } else
      setError(
        res.data.code === "expired_flow"
          ? "本次登录已过期，请回到原应用重新登录。"
          : problem(res.status),
      );
    setBusy(false);
  }

  if (sent)
    return (
      <div className="auth-form">
        <AuthHeading title="查看邮箱">
          如果邮箱已验证且账户设有密码，我们会发送重置链接。请在 15
          分钟内通过最新邮件中的链接重置密码。
        </AuthHeading>
        <Issue message={error} />
        <Button variant="outline" disabled={busy || wait > 0} onClick={() => void send()}>
          {wait ? `${wait} 秒后可重发` : "重新发送重置链接"}
        </Button>
        <details className="mail-help">
          <summary>没有收到邮件？</summary>
          <p>请检查邮箱地址和垃圾邮件文件夹。如果没有设置密码，请使用原来的登录方式。</p>
        </details>
        <button
          type="button"
          disabled={busy}
          className="auth-link"
          onClick={() => {
            setSent(false);
            setError("");
          }}
        >
          换个邮箱
        </button>
        <ReturnLink href={back} />
      </div>
    );
  return (
    <form
      className="auth-form"
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <AuthHeading title="重置密码">请输入账户已验证的邮箱。</AuthHeading>
      <AuthField
        type="email"
        label="邮箱"
        id="address"
        name="email"
        placeholder="输入邮箱地址"
        autoComplete="email"
        required
        maxLength={254}
        disabled={busy}
        value={email}
        onChange={(e) => setEmail(e.target.value)}
      />
      <Issue message={error} />
      <div className="grant-actions">
        <Button
          type="button"
          variant="outline"
          disabled={busy}
          onClick={() => window.location.replace(back)}
        >
          返回
        </Button>
        <Submit busy={busy} label="发送重置链接" />
      </div>
    </form>
  );
}
