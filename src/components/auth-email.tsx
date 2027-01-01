"use client";

import { Mail, UserRound } from "lucide-react";
import { type ReactNode, useEffect, useRef, useState } from "react";
import { CreatedAccount } from "./auth-created";
import { type EmailAction, type EmailStage, nextEmailStage } from "./auth-email-state";
import { type AuthApp, AuthField, AuthHeading, RequestContext, UsernameField } from "./auth-fields";
import { RegistrationTerms } from "./auth-info";
import { AuthCode } from "./auth-otp";
import type { useResend } from "./auth-resend";
import { connectionFailure, Issue, postIdentity, problem, Submit } from "./identity-ui";
import { Button } from "./ui/button";

type Props = {
  flow?: string;
  app?: AuthApp;
  email: string;
  setEmail: (email: string) => void;
  resend: ReturnType<typeof useResend>;
  onExpired?: () => void;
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
  app,
  email,
  setEmail,
  resend,
  onExpired,
  linkTicket,
  loginOnly,
  disabled,
  onBusy,
  onBack,
  before,
  after,
}: Props) {
  const [stage, setStage] = useState<EmailStage>({ name: "entry" });
  const [action, setAction] = useState<EmailAction>();
  const [error, setError] = useState("");
  const [invalid, setInvalid] = useState(false);
  const [taken, setTaken] = useState(false);
  const expired = "expired" in stage && !!stage.expired;
  const code = stage.name === "code" ? stage.code : "";
  const held = useRef(false);
  const form = useRef<HTMLFormElement>(null);
  const existing = loginOnly || !!linkTicket;
  const { wait } = resend;

  useEffect(() => {
    if (existing && !disabled && stage.name === "entry")
      form.current?.querySelector("input")?.focus();
  }, [existing, disabled, stage.name]);

  async function send(
    method: EmailAction,
    { username, leave }: { username?: string; leave?: boolean } = {},
  ) {
    if (disabled || held.current || (method === "start" && wait)) return;
    const ticket = "ticket" in stage ? stage.ticket : undefined;
    if (method !== "start" && !ticket) return;
    held.current = true;
    onBusy(true);
    setAction(method);
    setError("");
    setInvalid(false);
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
    if (!form.current) return;
    const next =
      ok || (method === "cancel" && data.code === "expired_code")
        ? nextEmailStage(stage, method, data, existing, username)
        : undefined;
    if (next?.name === "redirect") return window.location.replace(next.destination);
    if (method === "start" && (next || status === 429)) resend.start();
    if (next) setStage(next);
    else if (data.code === "username_unavailable" && stage.name === "signup") setTaken(true);
    else if (data.code === "invalid_code" && stage.name === "code") {
      setStage({ ...stage, code: "", resent: false });
      setInvalid(true);
      setError("验证码不正确，请输入最新邮件中的验证码。");
    } else if (data.code === "expired_code" && "ticket" in stage) {
      setStage(
        stage.name === "code" ? { ...stage, code: "", expired: true } : { ...stage, expired: true },
      );
      setInvalid(true);
      setError(
        stage.name === "signup"
          ? "邮箱验证已失效。请取消本次注册，再重新验证邮箱。"
          : "验证码已失效，请重新获取。",
      );
    } else if (
      linkTicket &&
      (data.code === "invalid_link" || data.code === "expired_flow" || status === 409)
    ) {
      return connectionFailure(status, data.code);
    } else if (data.code === "expired_flow" && onExpired) {
      onExpired();
      return;
    } else if (data.code === "invalid_link" || status === 401) {
      if (stage.name === "code") setStage({ ...stage, code: "", expired: true });
      setError("邮箱验证未通过，请返回并换一种登录方式。");
    } else {
      setInvalid(stage.name === "entry" && status === 400);
      setError(ok ? "暂时无法完成验证，请返回后重试。" : problem(status));
    }
    held.current = false;
    setAction(undefined);
    onBusy(false);
    if (next?.name === "entry" && leave) return onBack();
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLElement>("input:enabled, button:enabled")?.focus(),
    );
  }

  if (stage.name === "created")
    return (
      <CreatedAccount
        destination={stage.destination}
        username={stage.username}
        appName={app?.name}
        target={app && <RequestContext app={app} />}
      />
    );
  const back = (
    <Button
      type="button"
      variant="secondary"
      disabled={disabled}
      onClick={() => (stage.name === "entry" ? onBack() : void send("cancel", { leave: existing }))}
    >
      {stage.name === "signup" ? "取消" : "返回"}
    </Button>
  );
  if (stage.name === "signup")
    return (
      <form
        ref={form}
        className="auth-form"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          if (!expired)
            void send("create", {
              username: String(new FormData(e.currentTarget).get("username")),
            });
        }}
      >
        <AuthHeading title="设置用户名" app={app} icon={UserRound}>
          邮箱已验证。创建账户后，可用邮箱验证码登录。
        </AuthHeading>
        <UsernameField
          disabled={disabled || expired}
          invalid={taken}
          onChange={() => {
            setTaken(false);
            if (!expired) setError("");
          }}
          hint={
            taken ? (
              <span role="alert" className="text-destructive">
                这个用户名不可用，请换一个。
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
  const countdown = wait ? `${wait} 秒后可重发` : "";
  if (stage.name === "code") {
    const address = email.trim();
    const verify = (
      <Submit
        busy={action === "verify"}
        disabled={disabled || expired || code.length !== 6}
        label="验证并继续"
      />
    );
    return (
      <form
        ref={form}
        className="auth-form email-code"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6 && !expired) void send("verify");
        }}
      >
        <AuthHeading title={existing ? "使用已验证的邮箱登录" : "查看邮箱"} app={app} icon={Mail}>
          请输入发至{" "}
          <bdi>
            {address[0]}•••@{address.split("@")[1]}
          </bdi>{" "}
          的 6 位验证码，有效期为 5 分钟。
        </AuthHeading>
        <AuthCode
          value={code}
          onChange={(value) => {
            setStage({ ...stage, code: value, resent: false });
            setError("");
            setInvalid(false);
          }}
          disabled={disabled || expired}
          label="6 位邮箱验证码"
          errorId={invalid ? "email-code-error" : undefined}
        />
        {error && (
          <div className="auth-field-error" id="email-code-error">
            <Issue message={error} />
          </div>
        )}
        {stage.resent && !error && !code && (
          <p className="auth-note" role="status">
            已重新发送，请使用最新邮件中的验证码。
          </p>
        )}
        {existing ? (
          <div className="grant-actions">
            {back}
            {verify}
          </div>
        ) : (
          verify
        )}
        <div className="auth-mail-actions">
          <button
            className="auth-link"
            type="button"
            disabled={disabled}
            onClick={() => void send("cancel")}
          >
            换个邮箱
          </button>
          <button
            type="button"
            disabled={disabled || wait > 0}
            className="auth-resend"
            onClick={() => void send("start")}
          >
            {action === "start" ? "正在重新发送…" : countdown || "重新发送验证码"}
          </button>
        </div>
      </form>
    );
  }
  const submit = (
    <Submit
      busy={action === "start"}
      disabled={disabled || wait > 0}
      label={countdown || (linkTicket ? "发送邮箱验证码" : "发送验证码")}
    />
  );
  return (
    <div className={existing ? "auth-form" : "auth-form login-entry"}>
      {before}
      <form
        ref={form}
        className="auth-form email-entry"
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
          onChange={(e) => {
            setEmail(e.target.value);
            setError("");
            setInvalid(false);
          }}
          maxLength={254}
          disabled={disabled}
          invalid={invalid}
          aria-describedby={error ? "email-error" : undefined}
          required
        />
        {error && (
          <div id="email-error" className="auth-field-error">
            <Issue message={error} />
          </div>
        )}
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
