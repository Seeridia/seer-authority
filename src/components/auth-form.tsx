"use client";

import { ArrowLeft, Clock3, ShieldCheck } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { AuthHeading, RequestContext } from "./auth-fields";
import { AuthLogin, type LoginSettings } from "./auth-login";
import { secondsLeft } from "./auth-resend";
import { AuthorizationCard } from "./authorization-card";
import {
  connectionAction,
  connectionFailure,
  Issue,
  type LoginConnection,
  postIdentity,
  problem,
  ReturnLink,
} from "./identity-ui";
import { MethodButton } from "./login-methods";
import { Status } from "./status";
import { Spinner } from "./ui/spinner";
import { VerificationForm } from "./verification";

const expiredMessage = "请回到原应用重新登录，并在同一浏览器中完成验证。";
type Action = DisplayStep["stage"] | "switch" | "cancel";
type Props = LoginSettings & {
  challenge?: { id: string; expiresAt: number; linkTicket?: string };
  failedConnection?: LoginConnection;
};

function Remaining({ until }: { until: number }) {
  const [time, setTime] = useState("");
  useEffect(() => {
    function update() {
      const remaining = secondsLeft(until, Date.now());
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

export function AuthForm({
  last,
  connections = [],
  step,
  challenge,
  failedConnection,
  mail = false,
  mode,
}: Props) {
  const [passwordStatus, setPasswordStatus] = useState<number>();
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState<string>();
  const [terminal, setTerminal] = useState("");
  const failure = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);
  const lock = useRef(false);
  const stage = step?.stage ?? (challenge ? "totp" : "login");
  const expiresAt = challenge?.expiresAt ?? step?.expiresAt;
  const target = step && <RequestContext app={step} />;
  const expire = () => setTerminal(expiredMessage);
  useEffect(() => {
    if (terminal) failure.current?.focus();
  }, [terminal]);
  useEffect(() => {
    setReady(true);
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
    setPasswordStatus(undefined);
    if (action === "cancel" && challenge?.linkTicket) {
      await connectionAction({ action, ticket: challenge.linkTicket });
      return;
    }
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
        if (challenge?.linkTicket && result.status !== 401 && result.status !== 429)
          return connectionFailure(result.status, result.data.code);
        if (step && result.data.code === "expired_flow") expire();
        else if (challenge) {
          const reason =
            result.status === 401
              ? payload.securityKey
                ? "安全密钥验证未通过。"
                : "一次性密码验证未通过。"
              : problem(result.status);
          setTerminal(reason + (step ? "请从原应用重新登录。" : "请重新登录。"));
        } else setPasswordStatus(result.status);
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
              ? "安全密钥验证未通过，请重试或换一种验证方式。"
              : "验证码无效或已用过，请输入验证器生成的新验证码。",
          );
        else if (action === "login" && response.code === "invalid_request") setPasswordStatus(400);
        else if (action === "login" && response.code === "invalid_credentials")
          setPasswordStatus(401);
        else expire();
      }
    } catch {
      setTerminal("连接中断，无法确认结果。请返回原应用重试。");
    }
    setBusy(undefined);
    lock.current = false;
    if (action === "totp") requestAnimationFrame(() => document.getElementById("code")?.focus());
  }
  if (terminal)
    return (
      <>
        <div ref={failure} role="alert" tabIndex={-1}>
          <Status title={terminal === expiredMessage ? "登录请求已失效" : "未能完成登录"} warning>
            {target}
            {terminal}
          </Status>
        </div>
        <ReturnLink label={step ? "登录个人中心" : "返回登录"} />
      </>
    );
  if (stage !== "login" && busy === "switch")
    return (
      <p role="status" className="auth-inline">
        <Spinner />
        正在切换账户…
      </p>
    );
  if (stage === "consent" && step)
    return <AuthorizationCard step={step} disabled={disabled} pending={busy} send={send} />;
  const cancel =
    step || challenge?.linkTicket ? (
      <button
        type="button"
        className="auth-back"
        disabled={disabled}
        onClick={() => void send("cancel")}
      >
        {busy === "cancel" ? <Spinner /> : <ArrowLeft size={15} aria-hidden="true" />}
        {challenge?.linkTicket ? "取消" : "取消并返回应用"}
      </button>
    ) : (
      <ReturnLink />
    );
  if (step?.stage === "login" && failedConnection)
    return (
      <div className="auth-form">
        <AuthHeading app={step} title="第三方登录未完成">
          请重新授权，或选择其他登录方式。
        </AuthHeading>
        <Issue message={issue} />
        <MethodButton
          method={failedConnection.id}
          label={`重试 ${failedConnection.label} 登录`}
          flow={step.id}
          disabled={disabled}
          onBusy={(value) => setBusy(value ? failedConnection.id : undefined)}
          onIssue={setIssue}
          onExpired={expire}
        />
        <Link className="auth-link" href={`/sign-in?flow=${step.id}`} prefetch={false}>
          使用其他登录方式
        </Link>
        {cancel}
      </div>
    );
  if (stage === "totp") {
    const scope = challenge ? { ticket: challenge.id } : { flow: step?.id };
    return (
      <div className="auth-form factor-panel" onInput={issue ? () => setIssue("") : undefined}>
        <AuthHeading title="双重验证" icon={ShieldCheck} app={step}>
          {step?.identity ? (
            <>
              请验证当前账户 <bdi>{step.identity.name}</bdi>。
            </>
          ) : challenge?.linkTicket ? (
            "请完成已有账户的双重验证。"
          ) : (
            "确认是你本人后继续登录。"
          )}
        </AuthHeading>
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
  return (
    <AuthLogin
      last={last}
      mode={mode}
      step={step}
      mail={mail}
      connections={connections}
      busy={busy}
      disabled={disabled}
      setBusy={setBusy}
      onExpired={expire}
      passwordStatus={passwordStatus}
      clearError={() => setPasswordStatus(undefined)}
      submit={(email, password) => void send("login", { email, password })}
      cancel={step && cancel}
    />
  );
}
