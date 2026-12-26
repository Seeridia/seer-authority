"use client";

import { Info, MailCheck } from "lucide-react";
import Link from "next/link";
import { type FormEvent, useEffect, useState } from "react";
import { AuthField, AuthHeading, UsernameField } from "./auth-fields";
import { AccountInfo } from "./auth-info";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { MethodButton, OtherMethods } from "./login-methods";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";

type Request = { email: string; username?: string };
type Props = {
  purpose: "sign-up" | "forgot-password";
  flow?: string;
  github: boolean;
  mail: boolean;
};
export function MailRequest({ purpose, flow, github, mail }: Props) {
  const registration = purpose === "sign-up";
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Request>();
  const [previous, setPrevious] = useState<Request>();
  const [wait, setWait] = useState(0);
  const [error, setError] = useState("");
  const [agreed, setAgreed] = useState(false);
  const back = flow ? `/sign-in?flow=${flow}` : "/sign-in";
  useEffect(() => {
    if (wait <= 0) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);
  async function send(input: Request) {
    if (busy) return;
    setBusy(true);
    setError("");
    const res = await postIdentity(purpose, { ...input, flow });
    if (res.ok) {
      setSent(input);
      setWait(60);
    } else
      setError(
        res.data.code === "expired_flow"
          ? "原应用的登录请求已失效。请回到应用重新发起。"
          : problem(res.status),
      );
    setBusy(false);
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (registration && !agreed) return;
    const fields = new FormData(e.currentTarget);
    void send({
      email: String(fields.get("email")).trim(),
      username: registration ? String(fields.get("username")).trim() : undefined,
    });
  }
  if (sent)
    return (
      <div className="auth-form">
        <span className="step-icon">
          <MailCheck aria-hidden="true" />
        </span>
        <AuthHeading title="请检查你的邮箱">
          {registration
            ? "如果地址可以用于注册，确认邮件将发送到"
            : "如果该地址已注册并设有密码，重置邮件将发送到"}{" "}
          <bdi>{sent.email}</bdi>。打开邮件中的链接继续。
        </AuthHeading>
        <div className="mail-tip">
          <Info size={18} aria-hidden="true" />
          <div>
            链接在 15 分钟内有效<p>如有多封邮件，请打开最新的一封。</p>
          </div>
        </div>
        <Issue message={error} />
        <Button
          className="submit-action"
          variant="outline"
          disabled={busy || wait > 0}
          onClick={() => void send(sent)}
        >
          {wait > 0 ? `${wait} 秒后可重发` : "重新发送邮件"}
        </Button>
        <details className="mail-help">
          <summary>没有收到邮件？</summary>
          <p>
            请检查邮箱地址和垃圾邮件文件夹。
            {registration
              ? "如果已经有账户，请直接登录。"
              : "如果一直用 GitHub 登录，请先用 GitHub 登录，再到「登录与安全」设置密码。"}
          </p>
        </details>
        <button
          type="button"
          disabled={busy}
          className="auth-link"
          onClick={() => {
            setPrevious(sent);
            setSent(undefined);
            setError("");
          }}
        >
          更换邮箱
        </button>
        <ReturnLink href={back} />
      </div>
    );
  return (
    <div className="auth-form">
      <AuthHeading title={registration ? "创建 SEER 账户" : "忘记密码了？"}>
        {registration
          ? mail
            ? "我们会向你的邮箱发送一条确认链接。"
            : "用 GitHub 登录，再选一个用户名即可创建账户。"
          : "填写注册邮箱，我们会用邮件帮你重设密码。"}
      </AuthHeading>
      {mail && (
        <form className="auth-form" method="post" onSubmit={submit}>
          <AuthField
            type="email"
            label="邮箱地址"
            id="address"
            name="email"
            placeholder="name@example.org"
            autoComplete="email"
            required
            maxLength={254}
            disabled={busy}
            defaultValue={previous?.email}
          />
          {registration && (
            <>
              <UsernameField disabled={busy} defaultValue={previous?.username} />
              <div className="mail-agree">
                <Checkbox
                  aria-label="已阅读并同意使用条款和隐私说明"
                  id="terms"
                  checked={agreed}
                  onCheckedChange={setAgreed}
                  disabled={busy}
                  required
                />
                <label htmlFor="terms">已阅读并同意</label>
                <AccountInfo topic="terms" />和<AccountInfo topic="privacy" />
              </div>
            </>
          )}
          <Issue message={error} />
          <Submit busy={busy} label={registration ? "发送确认邮件" : "发送重置链接"} />
        </form>
      )}
      {!mail && <Issue message={error} />}
      {registration && github && (
        <>
          {mail && <OtherMethods>或者</OtherMethods>}
          <MethodButton
            method="github"
            label="使用 GitHub 继续"
            flow={flow}
            outline={mail}
            disabled={busy}
            onIssue={setError}
            onBusy={setBusy}
          />
        </>
      )}
      {registration ? (
        <ReturnLink label="已有账户，去登录" href={back} />
      ) : (
        <>
          <Link className="auth-link" href="/recover" prefetch={false}>
            无法使用验证器？
          </Link>
          <ReturnLink href={back} />
        </>
      )}
    </div>
  );
}
