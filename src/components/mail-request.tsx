"use client";

import { KeyRound, Mail } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { type AuthApp, AuthField, AuthHeading } from "./auth-fields";
import { useRecoveryDraft } from "./auth-recovery";
import { useResend } from "./auth-resend";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { Status } from "./status";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

export function MailRequest({ flow, app }: { flow?: string; app?: AuthApp }) {
  const { identifier } = useRecoveryDraft(flow);
  const [email, setEmail] = useState(identifier?.includes("@") ? identifier.trim() : "");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [expired, setExpired] = useState(false);
  const [status, setStatus] = useState<number>();
  const error = status === undefined ? "" : problem(status);
  const { wait, start } = useResend(email);
  const address = useRef<HTMLInputElement>(null);
  const outcome = useRef<HTMLDivElement>(null);
  const back = `/sign-in?mode=password${flow ? `&flow=${flow}` : ""}`;
  useEffect(() => {
    if (busy) return;
    if (sent || expired) outcome.current?.focus();
    else address.current?.focus();
  }, [busy, sent, expired]);

  async function send() {
    if (busy || wait || expired) return;
    setBusy(true);
    setStatus(undefined);
    const res = await postIdentity("forgot-password", { email: email.trim(), flow });
    if (res.ok || res.status === 429) start();
    if (res.ok) setSent(true);
    else if (res.data.code === "expired_flow") setExpired(true);
    else setStatus(res.status);
    setBusy(false);
  }

  const countdown = wait ? `${wait} 秒后可重发` : "";
  if (expired)
    return (
      <>
        <div role="alert" ref={outcome} tabIndex={-1}>
          <Status title="登录请求已失效" warning>
            请回到原应用重新登录，或单独申请密码重置链接。
          </Status>
        </div>
        <ReturnLink href="/forgot-password" label="重新申请重置链接" />
        <ReturnLink />
      </>
    );
  if (sent)
    return (
      <div className="auth-form">
        <div ref={outcome} tabIndex={-1} role="status">
          <AuthHeading title="查看邮箱" app={app} icon={Mail}>
            如果{" "}
            <bdi>
              {email.trim()[0]}•••@{email.trim().split("@")[1]}
            </bdi>{" "}
            已验证且账户设有密码，我们会发送重置链接。请在 15 分钟内打开最新邮件中的链接。
          </AuthHeading>
        </div>
        <Issue message={error} />
        <Button variant="secondary" disabled={busy || wait > 0} onClick={() => void send()}>
          {busy && <Spinner />}
          {countdown || "重新发送重置链接"}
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
            setStatus(undefined);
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
      <AuthHeading title="重置密码" app={app} icon={KeyRound}>
        请输入账户已验证的邮箱。
      </AuthHeading>
      <AuthField
        ref={address}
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
        onChange={(e) => {
          setEmail(e.target.value);
          setStatus(undefined);
        }}
        invalid={status === 400}
        aria-describedby={error ? "recovery-error" : undefined}
      />
      {error && (
        <div className="auth-field-error" id="recovery-error">
          <Issue message={error} />
        </div>
      )}
      <div className="grant-actions">
        <Button
          type="button"
          variant="secondary"
          disabled={busy}
          nativeButton={false}
          render={<Link prefetch={false} href={back} />}
        >
          返回
        </Button>
        <Submit busy={busy} disabled={wait > 0} label={countdown || "发送重置链接"} />
      </div>
    </form>
  );
}
