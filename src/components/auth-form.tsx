"use client";

import { ArrowLeft, ChevronRight, Clock3, Fingerprint, Mail, UserRound } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { EmailLogin } from "./auth-email";
import { AuthHeading } from "./auth-fields";
import { AuthorizationCard } from "./authorization-card";
import { Issue, postIdentity, problem, ReturnLink } from "./identity-ui";
import { MethodButton, OtherMethods } from "./login-methods";
import { PasswordSignIn } from "./password-sign-in";
import { Status } from "./status";
import { Spinner } from "./ui/spinner";
import { VerificationForm } from "./verification";

const expiredMessage = "请回到原应用重新发起登录，并在同一浏览器中完成验证。";
type Action = DisplayStep["stage"] | "switch" | "cancel";
type Props = {
  last?: import("@/server/identity/portal-events").LoginMethod;
  github?: boolean;
  mode?: "password" | "email";
  challenge?: { id: string; expiresAt: number };
  step?: DisplayStep;
  mail?: boolean;
};

function Remaining({ until }: { until: number }) {
  const [time, setTime] = useState("");
  useEffect(() => {
    function update() {
      const remaining = Math.max(0, Math.ceil((until - Date.now()) / 1000));
      setTime(
        [Math.floor(remaining / 60), remaining % 60]
          .map((n) => String(n).padStart(2, "0"))
          .join(":"),
      );
    }
    update();
    const timer = setInterval(update, 1000);
    return () => clearInterval(timer);
  }, [until]);
  return (
    <div className="auth-note clock">
      <Clock3 size={14} aria-hidden="true" />
      本次验证剩余 {time}
    </div>
  );
}

export function AuthForm({ last, github = false, step, challenge, mail = false, mode }: Props) {
  const [active, setActive] = useState(mode && (mode !== "email" || mail) ? mode : "methods");
  const [recent, remember] = useState(last);
  const [passkey, setPasskey] = useState(false);
  const [issue, setIssue] = useState(
    step?.method === "github" && !github ? "GitHub 登录暂时不可用，请选择其他方式。" : "",
  );
  const [busy, setBusy] = useState<string>();
  const [terminal, setTerminal] = useState("");
  const [ready, setReady] = useState(false);
  const lock = useRef(false);
  const stage = step?.stage ?? (challenge ? "totp" : "login");
  const expiresAt = challenge?.expiresAt ?? step?.expiresAt;
  useEffect(() => {
    setReady(true);
    setPasskey(!!window.PublicKeyCredential && !!navigator.credentials);
    const timer = expiresAt
      ? window.setTimeout(
          () => {
            setTerminal(
              (current) => current || (step ? expiredMessage : "本次验证已过期，请重新登录。"),
            );
          },
          Math.max(0, expiresAt - Date.now()),
        )
      : undefined;
    function onRestore(event: PageTransitionEvent) {
      if (event.persisted) window.location.reload();
    }
    window.addEventListener("pageshow", onRestore);
    return () => {
      clearTimeout(timer);
      window.removeEventListener("pageshow", onRestore);
    };
  }, [expiresAt, step]);
  const disabled = !ready || !!busy || !!terminal;
  async function send(action: Action, payload: Record<string, unknown> = {}) {
    if (disabled || lock.current) return;
    lock.current = true;
    setBusy(action === "consent" && payload.accept === false ? "decline" : action);
    setIssue("");
    try {
      if (!step || (challenge && action !== "cancel")) {
        const result = await postIdentity(
          challenge ? "complete-login" : "sign-in",
          challenge
            ? { ticket: challenge.id, ...payload }
            : { identifier: payload.email, password: payload.password },
        );
        if (result.ok && typeof result.data.location === "string") {
          window.location.replace(result.data.location);
          return;
        }
        if (challenge)
          setTerminal(
            result.status === 401
              ? payload.securityKey
                ? "安全密钥验证未通过，请重新登录。"
                : "验证码无效或已用过，请重新登录。"
              : problem(result.status),
          );
        else
          setIssue(
            result.status === 401 ? "登录失败，请检查邮箱、用户名和密码。" : problem(result.status),
          );
      } else {
        const result = await fetch("/api/v1/interaction", {
          method: "POST",
          headers: { "content-type": "application/json" },
          redirect: "error",
          cache: "no-store",
          body: JSON.stringify({ action, flow: step.id, ...payload }),
          signal: AbortSignal.timeout(20_000),
        });
        const response = await result.json();
        if (result.ok && typeof response.location === "string") {
          window.location.replace(response.location);
          return;
        }
        if (result.status === 429) setTerminal("尝试次数过多，请稍后从原应用重新登录。");
        else if (result.status >= 500) setTerminal("暂时无法完成验证，请稍后从原应用重新登录。");
        else if (action === "totp" && response.code === "invalid_challenge")
          setIssue(
            payload.securityKey
              ? "未能验证安全密钥，请重试或选择其他可用方式。"
              : "验证码无效或已用过，请输入新的验证码。",
          );
        else if (action === "login" && response.code === "invalid_request")
          setIssue("请输入有效的邮箱或用户名。");
        else if (action === "login" && response.code === "invalid_credentials")
          setIssue("登录失败，请检查邮箱、用户名和密码。");
        else setTerminal(expiredMessage);
      }
    } catch {
      setTerminal("连接中断，无法确认结果。请返回原应用重试。");
    }
    setBusy(undefined);
    lock.current = false;
    requestAnimationFrame(() =>
      document.getElementById(stage === "login" ? "password" : "code")?.focus(),
    );
  }
  if (terminal)
    return (
      <>
        <Status title={terminal === expiredMessage ? "登录请求已失效" : "未能完成登录"} warning>
          {terminal}
        </Status>
        <ReturnLink />
      </>
    );
  if (stage === "consent" && step)
    return <AuthorizationCard step={step} disabled={disabled} pending={busy} send={send} />;
  const cancel = step ? (
    <button
      type="button"
      className="auth-back"
      disabled={disabled}
      onClick={() => void send("cancel")}
    >
      <ArrowLeft size={15} aria-hidden="true" />
      取消并返回应用
    </button>
  ) : (
    <ReturnLink />
  );
  if (stage === "totp") {
    const scope = challenge ? { ticket: challenge.id } : { flow: step?.id };
    return (
      <div className="auth-form factor-panel">
        <AuthHeading title="双重验证">确认是你本人后继续登录。</AuthHeading>
        {step && (
          <p className="request-caption">
            继续访问 <bdi>{step.name}</bdi> · <bdi>{step.host}</bdi>
          </p>
        )}
        <VerificationForm
          key={challenge?.id ?? step?.id}
          id="code"
          expiresAt={expiresAt}
          query={{ path: "identity/factor/methods", body: scope }}
          options={() => ({ path: "identity/factor/options", body: scope })}
          accept="验证"
          disabled={disabled}
          beforeSubmit={
            <>
              {expiresAt && <Remaining until={expiresAt} />}
              <Issue message={issue} />
            </>
          }
          onVerify={(fields) => send("totp", fields)}
        />
        <Link
          className="auth-link"
          href={
            challenge
              ? `/recover?ticket=${challenge.id}`
              : step
                ? `/recover?flow=${step.id}`
                : "/recover"
          }
          prefetch={false}
        >
          使用恢复码
        </Link>
        {step?.identity && (
          <button
            type="button"
            className="auth-link"
            disabled={disabled}
            onClick={() => void send("switch")}
          >
            使用其他账户
          </button>
        )}
        {cancel}
      </div>
    );
  }
  const suffix = step ? `?flow=${step.id}` : "";
  const back = () => {
    setIssue("");
    setActive("methods");
  };
  if (active === "password")
    return (
      <div className="auth-form">
        <AuthHeading title="使用密码登录" />
        <PasswordSignIn
          disabled={disabled}
          busy={busy === "login"}
          error={issue}
          label="登录"
          submit={(email, password) => void send("login", { email, password })}
          action={step ? "/api/v1/interaction" : undefined}
          forgot={mail ? `/forgot-password${suffix}` : undefined}
          back={back}
        />
      </div>
    );
  const options = {
    flow: step?.id,
    preferred: mode ? undefined : step?.method,
    disabled,
    onIssue: setIssue,
  };
  const emailOnly = active === "email";
  const known =
    !step?.method &&
    active === "methods" &&
    !mode &&
    recent &&
    (recent === "github"
      ? github
      : recent === "passkey"
        ? passkey
        : recent === "email"
          ? mail
          : true)
      ? recent
      : undefined;
  const methodNames = {
    github: "GitHub",
    password: "密码",
    passkey: "通行密钥",
    email: "邮箱验证码",
  };
  const git = github && (
    <MethodButton
      method="github"
      label="使用 GitHub 继续"
      {...options}
      alternative={!!known && known !== "github"}
      outline={known !== "github"}
      onBusy={(value) => setBusy(value ? "github" : undefined)}
    />
  );
  const key = passkey && (
    <MethodButton
      method="passkey"
      label="使用通行密钥"
      {...options}
      alternative={!!known && known !== "passkey"}
      outline={known !== "passkey"}
      onBusy={(value) => setBusy(value ? "passkey" : undefined)}
    />
  );
  const previous = known && known !== "email";
  const password = (
    <button
      type="button"
      className={
        previous
          ? known === "password"
            ? "submit-action primary-method"
            : "method-row"
          : "auth-link password-option"
      }
      disabled={disabled}
      onClick={() => {
        setIssue("");
        setActive("password");
      }}
    >
      {previous && <UserRound size={18} />}使用用户名和密码
      {previous && known !== "password" && <ChevronRight size={16} />}
    </button>
  );
  const choice = known === "passkey" ? key : known === "github" ? git : password;
  const before =
    active === "new-email" ? (
      <>
        <AuthHeading title="使用邮箱登录或注册" />
        <button type="button" className="auth-link" onClick={back}>
          返回其他登录方式
        </button>
      </>
    ) : emailOnly ? (
      <AuthHeading title="使用已验证的邮箱登录">输入与账户关联的邮箱。</AuthHeading>
    ) : (
      <>
        <AuthHeading
          mark={step?.iconPixels ?? (step?.name === "Blog" ? null : undefined)}
          title={
            known
              ? step
                ? `继续登录 ${step.name}`
                : "继续登录"
              : step
                ? `登录 ${step.name}`
                : "登录或注册"
          }
        >
          {step && <bdi>{step.host}</bdi>}
          {known && <span className="last-method">上次使用 {methodNames[known]} 登录。</span>}
        </AuthHeading>
        {previous ? (
          <>
            {choice}
            <div className="method-choices">
              {known !== "github" && git}
              {known !== "passkey" && key}
              {mail && (
                <button
                  type="button"
                  className="method-row"
                  disabled={disabled}
                  onClick={() => {
                    setIssue("");
                    setActive("new-email");
                  }}
                >
                  <Mail size={18} />
                  <span>
                    使用邮箱<small>接收 6 位验证码</small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              )}
              {known !== "password" && password}
            </div>
          </>
        ) : (
          !known && (
            <>
              {git}
              {key}
            </>
          )
        )}
        <Issue message={issue} />
        {!known && mail && (github || passkey) && <OtherMethods>或</OtherMethods>}
      </>
    );
  const after = !emailOnly && (
    <>
      {!known && (mail || github) && <p className="auth-hint">首次登录时将创建账户。</p>}
      {known === "email" && (
        <div className="method-choices">
          {git}
          {key}
        </div>
      )}
      {!previous && password}
      {known && (
        <div className="login-preference">
          <button
            type="button"
            disabled={disabled}
            className="auth-link"
            title="此浏览器记住登录方式 30 天。清除后不会退出账户。"
            onClick={async () => {
              try {
                const result = await postIdentity("clear-preference", {});
                if (result.ok) remember(undefined);
                else setIssue(problem(result.status));
              } catch {
                setIssue(problem(0));
              }
            }}
          >
            清除登录偏好
          </button>
        </div>
      )}
      {step && cancel}
    </>
  );
  return (
    <>
      {busy === "passkey" && (
        <div className="auth-form" role="status">
          <span className="step-icon">
            <Fingerprint aria-hidden="true" />
          </span>
          <AuthHeading title="确认是你本人">按浏览器提示，使用面容、指纹或设备密码。</AuthHeading>
          <p className="auth-inline">
            <Spinner />
            等待浏览器确认…
          </p>
          <button
            type="button"
            className="auth-link"
            onClick={async () => {
              const { WebAuthnAbortService } = await import("@simplewebauthn/browser");
              WebAuthnAbortService.cancelCeremony();
            }}
          >
            换一种方式
          </button>
        </div>
      )}
      <div hidden={busy === "passkey"}>
        {mail && !previous ? (
          <EmailLogin
            flow={step?.id}
            appName={step?.name}
            loginOnly={emailOnly}
            disabled={disabled}
            onBusy={(value) => setBusy(value ? "email" : undefined)}
            before={before}
            after={after}
            onBack={back}
          />
        ) : (
          <div className="auth-form login-entry">
            {before}
            {after}
          </div>
        )}
      </div>
    </>
  );
}
