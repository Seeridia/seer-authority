"use client";

import { REGEXP_ONLY_DIGITS } from "input-otp";
import { ArrowLeft, Clock3, Fingerprint, Smartphone } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { AuthHeading } from "./auth-fields";
import { AccountInfo } from "./auth-info";
import { AuthorizationCard } from "./authorization-card";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { MethodButton, OtherMethods } from "./login-methods";
import { PasswordSignIn } from "./password-sign-in";
import { Status } from "./status";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "./ui/input-otp";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "./ui/tabs";

const expiredMessage = "请回到原应用重新发起登录，并在同一浏览器中完成验证。";
type Action = DisplayStep["stage"] | "switch" | "cancel";
type Props = {
  github?: boolean;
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

export function AuthForm({ github = false, step, challenge, mail = false }: Props) {
  const [active, setActive] = useState(step?.method === "passkey" ? "passkey" : "password");
  const [code, setCode] = useState("");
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
    const timer = expiresAt
      ? window.setTimeout(
          () => {
            setCode("");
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
            result.status === 401 ? "验证码无效或已用过，请重新登录。" : problem(result.status),
          );
        else
          setIssue(result.status === 401 ? "邮箱、用户名或密码不正确。" : problem(result.status));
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
          setIssue("验证码无效或已用过，请输入新的验证码。");
        else if (action === "login" && response.code === "invalid_request")
          setIssue("请输入有效的邮箱或用户名。");
        else if (action === "login" && response.code === "invalid_credentials")
          setIssue("邮箱、用户名或密码不正确。");
        else setTerminal(expiredMessage);
      }
    } catch {
      setTerminal("连接中断，无法确认结果。请返回原应用重试。");
    }
    setCode("");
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
  if (stage === "totp")
    return (
      <form
        className="auth-form factor-panel"
        method="post"
        onSubmit={(e) => {
          e.preventDefault();
          if (code.length === 6) void send("totp", { code });
        }}
      >
        <span className="step-icon">
          <Smartphone aria-hidden="true" />
        </span>
        <AuthHeading title="双重验证">
          打开验证器，输入 SEER Authority 下的 6 位动态码。
        </AuthHeading>
        {step && (
          <p className="request-caption">
            继续前往 <bdi>{step.name}</bdi> · <bdi>{step.host}</bdi>
          </p>
        )}
        <div className="otp-field">
          <InputOTP
            maxLength={6}
            id="code"
            name="code"
            autoComplete="one-time-code"
            aria-label="6 位动态码"
            value={code}
            onChange={setCode}
            disabled={disabled}
            inputMode="numeric"
            pattern={REGEXP_ONLY_DIGITS}
            required
          >
            <InputOTPGroup>
              {[0, 1, 2, 3, 4, 5].map((i) => (
                <InputOTPSlot index={i} key={i} />
              ))}
            </InputOTPGroup>
          </InputOTP>
          {expiresAt && <Remaining until={expiresAt} />}
        </div>
        <Issue message={issue} />
        <Submit
          busy={busy === "totp"}
          disabled={disabled || code.length !== 6}
          label={step ? "验证并继续" : "验证并登录"}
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
          无法使用验证器？用恢复码重新绑定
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
      </form>
    );
  const suffix = step ? `?flow=${step.id}` : "";
  const options = {
    flow: step?.id,
    preferred: step?.method,
    disabled,
    onBusy: (value: boolean) => setBusy(value ? "method" : undefined),
    onIssue: setIssue,
  };
  return (
    <div className="sign-in-panel">
      {step ? (
        <h1 className="request-caption">
          登录到 <bdi>{step.name}</bdi> · <bdi>{step.host}</bdi>
        </h1>
      ) : (
        <h1 className="sr-only">登录 SEER 身份中心</h1>
      )}
      <Tabs
        className="login-tabs"
        value={active}
        onValueChange={(value) => {
          setActive(String(value));
          setIssue("");
        }}
      >
        <TabsList aria-label="登录方式">
          <TabsTrigger value="password" disabled={!!busy}>
            密码登录
          </TabsTrigger>
          <TabsTrigger value="passkey" disabled={!!busy}>
            通行密钥
          </TabsTrigger>
        </TabsList>
        <TabsContent tabIndex={-1} value="password">
          <PasswordSignIn
            disabled={disabled}
            busy={busy === "login"}
            error={issue}
            label={step ? "登录并继续" : "登录"}
            submit={(email, password) => void send("login", { email, password })}
            action={step ? "/api/v1/interaction" : undefined}
            forgot={mail ? `/forgot-password${suffix}` : undefined}
          />
        </TabsContent>
        <TabsContent tabIndex={-1} value="passkey">
          <div className="passkey-panel">
            <span className="step-icon">
              <Fingerprint aria-hidden="true" />
            </span>
            <AuthHeading title="使用通行密钥">
              使用设备的指纹、面容或锁屏密码，
              <br />
              也可以通过附近的手机确认登录。
            </AuthHeading>
            <Issue message={issue} />
            <MethodButton method="passkey" label="选择通行密钥" {...options} />
          </div>
        </TabsContent>
      </Tabs>
      {github && (
        <>
          <OtherMethods />
          <MethodButton method="github" label="使用 GitHub 登录" {...options} outline />
        </>
      )}
      {(mail || github) && (
        <p className="signup-prompt">
          还没有账户？{" "}
          <Link className="auth-link" prefetch={false} href={`/sign-up${suffix}`}>
            创建账户
          </Link>
        </p>
      )}
      <div className="login-links">
        <AccountInfo topic="help" />
        {step && cancel}
      </div>
    </div>
  );
}
