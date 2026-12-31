"use client";

import { type ReactNode, useEffect, useRef, useState } from "react";
import { CreatedAccount } from "./auth-created";
import { AuthField, AuthHeading, UsernameField } from "./auth-fields";
import { RegistrationTerms } from "./auth-info";
import { AuthCode } from "./auth-otp";
import { connectionFailure, Issue, postIdentity, problem, Submit } from "./identity-ui";
import { Button } from "./ui/button";

type Props = {
  flow?: string;
  appName?: string;
  linkTicket?: string;
  loginOnly?: boolean;
  disabled: boolean;
  onBusy: (value: boolean) => void;
  onBack: () => void;
  before?: ReactNode;
  after?: ReactNode;
};

export function EmailLogin({
  flow,
  appName,
  linkTicket,
  loginOnly,
  disabled,
  onBusy,
  onBack,
  before,
  after,
}: Props) {
  const [email, setEmail] = useState("");
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [created, setCreated] = useState("");
  const [action, setAction] = useState("");
  const [error, setError] = useState("");
  const [taken, setTaken] = useState(false);
  const [wait, setWait] = useState(0);
  const [expired, setExpired] = useState(false);
  const held = useRef(false);
  const existing = loginOnly || !!linkTicket;
  useEffect(() => {
    if (!wait || verified) return;
    const timer = window.setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait, verified]);

  async function send(method: "start" | "verify" | "create" | "cancel", username?: string) {
    if (disabled || held.current) return;
    held.current = true;
    onBusy(true);
    setAction(method);
    setError("");
    setTaken(false);
    const payload =
      method === "start"
        ? { email: email.trim(), flow, linkTicket, loginOnly: existing || undefined }
        : method === "verify"
          ? { ticket, code }
          : method === "create"
            ? { ticket, username }
            : { ticket };
    const { ok, status, data } = await postIdentity(`email/${method}`, payload);
    setCode("");
    if (method === "cancel") {
      setTicket("");
      setVerified(false);
      setExpired(false);
      setWait(0);
      if (existing) onBack();
    } else if (ok && typeof data.location === "string") {
      if (method === "create") setCreated(data.location);
      else {
        window.location.replace(data.location);
        return;
      }
    } else if (ok && method === "start" && typeof data.ticket === "string") {
      setTicket(data.ticket);
      setExpired(false);
      setWait(60);
    } else if (ok && data.signup === true && !existing) {
      setVerified(true);
    } else if (data.code === "username_unavailable") setTaken(true);
    else if (data.code === "invalid_code") setError("验证码不正确，请输入最新邮件中的验证码。");
    else if (data.code === "expired_code") {
      setExpired(true);
      setError(
        verified
          ? "邮箱验证已失效。请取消本次注册，再重新验证邮箱。"
          : "验证码已失效，请重新获取。",
      );
    } else if (
      linkTicket &&
      (data.code === "invalid_link" || data.code === "expired_flow" || status === 409)
    ) {
      return connectionFailure(status, data.code);
    } else if (data.code === "expired_flow") {
      setExpired(true);
      setError("本次登录已过期，请从原应用重新登录。");
    } else if (data.code === "invalid_link" || status === 401) {
      setExpired(true);
      setError("无法用这个邮箱登录。请返回并选择已有账户的登录方式。");
    } else setError(problem(status));
    setAction("");
    held.current = false;
    onBusy(false);
    requestAnimationFrame(() =>
      (
        document.getElementById(method === "cancel" ? "address" : "username") ??
        document.getElementById("code")
      )?.focus(),
    );
  }

  if (created) return <CreatedAccount destination={created} appName={appName} />;
  const back = (
    <Button
      type="button"
      variant="outline"
      disabled={disabled}
      onClick={() => (ticket ? void send("cancel") : onBack())}
    >
      {verified ? "取消" : "返回"}
    </Button>
  );
  if (verified)
    return (
      <form
        className="auth-form"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          void send("create", String(new FormData(e.currentTarget).get("username")));
        }}
      >
        <AuthHeading title="设置用户名">邮箱已验证。创建账户后，可用邮箱验证码登录。</AuthHeading>
        <UsernameField
          disabled={disabled}
          invalid={taken}
          onChange={() => setTaken(false)}
          hint={
            taken ? (
              <span role="alert" className="text-destructive">
                用户名已被使用，请换一个。
              </span>
            ) : (
              "3–30 个字符，可使用英文字母、数字、点和下划线。"
            )
          }
        />
        <RegistrationTerms />
        <Issue message={error} />
        <div className="grant-actions">
          {back}
          <Submit busy={action === "create"} disabled={disabled || expired} label="创建账户" />
        </div>
      </form>
    );
  if (ticket) {
    const submit = (
      <Submit
        busy={action === "verify"}
        disabled={disabled || expired || code.length !== 6}
        label="验证并继续"
      />
    );
    return (
      <form
        className="auth-form"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6 && !expired) void send("verify");
        }}
      >
        <AuthHeading title={existing ? "使用已验证的邮箱登录" : "查看邮箱"}>
          请输入发至{" "}
          <bdi>
            {email.trim()[0]}•••@{email.trim().split("@")[1]}
          </bdi>{" "}
          的 6 位验证码，有效期为 5 分钟。
        </AuthHeading>
        <AuthCode
          value={code}
          onChange={setCode}
          disabled={disabled || expired}
          label="6 位邮箱验证码"
        />
        <Issue message={error} />
        {existing ? (
          <div className="grant-actions">
            {back}
            {submit}
          </div>
        ) : (
          submit
        )}
        <div className="auth-mail-actions">
          {!existing && (
            <button
              className="auth-link"
              type="button"
              disabled={disabled}
              onClick={() => void send("cancel")}
            >
              换个邮箱
            </button>
          )}
          <button
            type="button"
            disabled={disabled || wait > 0}
            className="auth-resend"
            onClick={() => void send("start")}
          >
            {wait ? `${wait} 秒后可重发` : "重新发送验证码"}
          </button>
        </div>
      </form>
    );
  }
  const submit = (
    <Submit
      busy={action === "start"}
      disabled={disabled}
      label={linkTicket ? "发送邮箱验证码" : "发送验证码"}
    />
  );
  return (
    <div className={existing ? "auth-form" : "auth-form login-entry"}>
      {before}
      <form
        className="auth-form"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          void send("start");
        }}
      >
        <AuthField
          label={linkTicket ? "已有账户的邮箱" : "邮箱"}
          type="email"
          name="email"
          id="address"
          autoComplete="email"
          placeholder="输入邮箱地址"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          maxLength={254}
          disabled={disabled}
          required
        />
        <Issue message={error} />
        {existing ? (
          <div className="grant-actions">
            {back}
            {submit}
          </div>
        ) : (
          submit
        )}
      </form>
      {after}
    </div>
  );
}
