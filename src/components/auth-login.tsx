"use client";

import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Fingerprint,
  Link2,
  LockKeyhole,
  Mail,
} from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { EmailLogin } from "./auth-email";
import { AuthHeading, LoginHeading } from "./auth-fields";
import { useRecoveryDraft } from "./auth-recovery";
import { useResend } from "./auth-resend";
import {
  connectionAction,
  Issue,
  type LoginConnection,
  postIdentity,
  problem,
} from "./identity-ui";
import { ConnectionMark, MethodButton, OtherMethods } from "./login-methods";
import { PasswordSignIn } from "./password-sign-in";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

export type LoginSettings = {
  last?: import("@/server/identity/portal-events").LoginMethod;
  connections?: LoginConnection[];
  mode?: "password" | "email";
  step?: DisplayStep;
  mail?: boolean;
};

type Props = LoginSettings & {
  disabled: boolean;
  busy?: string;
  setBusy: (action?: string) => void;
  onExpired: () => void;
  passwordStatus?: number;
  clearError: () => void;
  submit: (identifier: string, password: string) => void;
  cancel?: ReactNode;
};

export function AuthLogin({
  last,
  mode,
  step,
  connections = [],
  mail,
  busy,
  disabled,
  setBusy,
  onExpired,
  passwordStatus,
  clearError,
  submit,
  cancel,
}: Props) {
  const [active, setActive] = useState<"methods" | "email" | "password" | "connect" | "new-email">(
    mode && (mode !== "email" || mail) ? mode : "methods",
  );
  const draft = useRecoveryDraft(step?.id);
  const [returning, setReturning] = useState(mode === "password" && draft.identifier !== undefined);
  const [identifier, setIdentifier] = useState(mode === "password" ? draft.identifier : undefined);
  const [email, setEmail] = useState("");
  const resend = useResend(email);
  const [recent, remember] = useState(last);
  const [passkey, setPasskey] = useState(false);
  const [issue, setIssue] = useState(
    step?.method && step.method !== "passkey" && !connections.some(({ id }) => id === step.method)
      ? "指定的登录方式暂时不可用，请选择其他方式。"
      : "",
  );
  useEffect(() => {
    const supported = !!window.PublicKeyCredential && !!navigator.credentials;
    setPasskey(supported);
    if (step?.method === "passkey" && !supported)
      setIssue("此浏览器不支持通行密钥，请换用其他登录方式。");
  }, [step?.method]);
  const suffix = step ? `?flow=${step.id}` : "";
  const choose = (method: "connect" | "password" | "new-email") => {
    setIssue("");
    setActive(method);
    if (method !== "password")
      requestAnimationFrame(() =>
        document.getElementById(method === "connect" ? "first-connection" : "address")?.focus(),
      );
  };
  const back = () => {
    setIssue("");
    clearError();
    setReturning(false);
    setActive("methods");
    requestAnimationFrame(() =>
      document.getElementById(active === "email" ? "address" : `choose-${active}`)?.focus(),
    );
  };
  if (active === "connect")
    return (
      <div className="auth-form">
        <AuthHeading title="关联已有账号" app={step} icon={Link2}>
          选择要关联的新平台。你需要先验证原来的 SEER 账户，再授权新平台。
        </AuthHeading>
        <div className="method-choices">
          {connections.map(({ id, label }, index) => (
            <button
              type="button"
              id={index === 0 ? "first-connection" : undefined}
              key={id}
              className="method-row"
              disabled={disabled}
              onClick={() => {
                setBusy(id);
                void connectionAction({
                  action: "begin",
                  target: id,
                  operation: "link",
                  portal: false,
                  flow: step?.id,
                });
              }}
            >
              {busy === id ? <Spinner /> : <ConnectionMark id={id} />}
              <span>
                关联 <bdi>{label}</bdi>
              </span>
              <ChevronRight size={16} aria-hidden="true" />
            </button>
          ))}
        </div>
        <button type="button" className="auth-back" disabled={disabled} onClick={back}>
          <ArrowLeft size={15} aria-hidden="true" />
          返回登录
        </button>
      </div>
    );
  if (active === "password")
    return (
      <div className="auth-form">
        <PasswordSignIn
          heading={<AuthHeading title="使用密码登录" app={step} icon={LockKeyhole} />}
          returning={returning}
          disabled={disabled}
          busy={busy === "login"}
          identifier={identifier ?? email.trim()}
          status={passwordStatus}
          clearError={clearError}
          label="登录"
          submit={submit}
          action={step ? "/api/v1/interaction" : undefined}
          forgot={mail ? `/forgot-password${suffix}` : undefined}
          onForgot={draft.remember}
          back={(value) => {
            setIdentifier(value);
            back();
          }}
        />
        {step && cancel}
      </div>
    );
  const options = {
    flow: step?.id,
    preferred: mode ? undefined : step?.method,
    disabled,
    onIssue: setIssue,
    onExpired,
  };
  const emailOnly = active === "email";
  const recentConnection = connections.find(({ id }) => id === recent);
  const recentLabel =
    recentConnection?.label ??
    (recent === "password"
      ? "密码"
      : recent === "passkey" && passkey
        ? "通行密钥"
        : recent === "email" && mail
          ? "邮箱验证码"
          : undefined);
  const known = !step?.method && active === "methods" && !mode && recentLabel ? recent : undefined;
  const external = ({ id, label }: LoginConnection) => (
    <MethodButton
      key={id}
      method={id}
      label={`使用 ${label} 继续`}
      {...options}
      alternative={!!known && known !== id}
      outline={known !== id}
      onBusy={(value) => setBusy(value ? id : undefined)}
    />
  );
  const alternatives = connections.filter(({ id }) => id !== known).map(external);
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
  const primaryPassword = known === "password" || (!passkey && !mail && !connections.length);
  const password = primaryPassword ? (
    <Button
      type="button"
      className="submit-action"
      id="choose-password"
      disabled={disabled}
      onClick={() => choose("password")}
    >
      <LockKeyhole aria-hidden="true" />
      使用用户名和密码
    </Button>
  ) : (
    <button
      type="button"
      id="choose-password"
      className={previous ? "method-row" : "auth-link password-option"}
      disabled={disabled}
      onClick={() => choose("password")}
    >
      {previous && <LockKeyhole size={18} aria-hidden="true" />}
      使用用户名和密码
      {previous ? (
        <ChevronRight size={16} aria-hidden="true" />
      ) : (
        <ArrowRight size={16} aria-hidden="true" />
      )}
    </button>
  );
  const choice =
    known === "passkey" ? key : recentConnection ? external(recentConnection) : password;
  const heading = known
    ? "继续登录"
    : !step && (mail || connections.length)
      ? "登录或注册"
      : "登录";
  const before =
    active === "new-email" ? (
      <>
        <AuthHeading title="使用邮箱登录或注册" app={step} icon={Mail}>
          首次使用？验证邮箱后可设置用户名并注册。
        </AuthHeading>
        <button type="button" className="auth-link" disabled={disabled} onClick={back}>
          返回其他登录方式
        </button>
      </>
    ) : emailOnly ? (
      <AuthHeading title="使用已验证的邮箱登录" app={step} icon={Mail}>
        输入与账户关联的邮箱。
      </AuthHeading>
    ) : (
      <>
        <LoginHeading title={heading} app={step} recent={known ? recentLabel : undefined} />
        {previous ? (
          <>
            {choice}
            <div className="method-choices">
              {alternatives}
              {known !== "passkey" && key}
              {mail && (
                <button
                  type="button"
                  id="choose-new-email"
                  className="method-row"
                  disabled={disabled}
                  onClick={() => choose("new-email")}
                >
                  <Mail size={18} aria-hidden="true" />
                  <span>
                    使用邮箱<small>接收 6 位验证码</small>
                  </span>
                  <ChevronRight size={16} aria-hidden="true" />
                </button>
              )}
              {known !== "password" && password}
            </div>
          </>
        ) : !known && (connections.length > 0 || passkey) ? (
          <div className="login-providers">
            {alternatives}
            {key}
          </div>
        ) : null}
        <Issue message={issue} />
        {!known && mail && (connections.length > 0 || passkey) && <OtherMethods>或</OtherMethods>}
      </>
    );
  const after =
    active === "methods" ? (
      <>
        {known === "email" && (alternatives.length > 0 || key) && (
          <div className="method-choices">
            {alternatives}
            {key}
          </div>
        )}
        <div className="login-links">
          {!previous && password}
          {!previous && mail && (
            <p className="auth-hint">首次使用邮箱？验证后可设置用户名并注册。</p>
          )}
          {connections.length > 0 && (
            <button
              type="button"
              id="choose-connect"
              className="auth-link"
              disabled={disabled}
              onClick={() => choose("connect")}
            >
              关联已有账号
            </button>
          )}
          {connections.length > 0 && (
            <p className="connection-hint">
              新平台账号首次登录会自动注册 SEER 账户，邮箱相同也不会合并。已有账户请先关联。
            </p>
          )}
          {known && (
            <div className="login-preference">
              <button
                type="button"
                disabled={disabled}
                className="auth-link"
                title="此浏览器记住登录方式 30 天。清除后不会退出账户。"
                onClick={async () => {
                  setBusy("preference");
                  setIssue("");
                  const result = await postIdentity("clear-preference", {});
                  if (result.ok) remember(undefined);
                  else setIssue(problem(result.status));
                  setBusy(undefined);
                  requestAnimationFrame(() => {
                    document
                      .querySelector<HTMLElement>(
                        result.ok
                          ? ".login-entry input:enabled, .login-entry button:enabled"
                          : ".login-preference button",
                      )
                      ?.focus();
                  });
                }}
              >
                {busy === "preference" && <Spinner />}清除登录偏好
              </button>
            </div>
          )}
          {step && cancel}
        </div>
      </>
    ) : (
      step && cancel
    );
  return (
    <>
      {busy === "passkey" && (
        <div className="auth-form" role="status">
          <AuthHeading title="确认是你本人" app={step} icon={Fingerprint}>
            按浏览器提示，使用面容、指纹或设备密码。
          </AuthHeading>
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
            app={step}
            resend={resend}
            email={email}
            setEmail={setEmail}
            onExpired={onExpired}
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
