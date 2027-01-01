"use client";

import { Link2, ShieldCheck, Unlink } from "lucide-react";
import { useEffect, useState } from "react";
import { EmailLogin } from "./auth-email";
import { AuthHeading } from "./auth-fields";
import { useResend } from "./auth-resend";
import { AccountRow } from "./authorization-card";
import {
  connectionAction,
  connectionFailure,
  Issue,
  type LoginConnection,
  postIdentity,
  problem,
  ReturnLink,
  temporaryFailure,
} from "./identity-ui";
import { ConnectionMark, MethodButton } from "./login-methods";
import { PasswordSignIn } from "./password-sign-in";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Pending = {
  stage: "verify" | "authorize" | "confirm";
  operation: "link" | "unlink";
  target: LoginConnection;
  connections: LoginConnection[];
  account?: { name: string; username: string };
  login?: string;
  mail: boolean;
  portal: boolean;
};

export function ConnectionFlow({ ticket }: { ticket: string }) {
  const [pending, setPending] = useState<Pending>();
  const [mode, setMode] = useState<"methods" | "email" | "password">("methods");
  const [identifier, setIdentifier] = useState("");
  const [passwordStatus, setPasswordStatus] = useState<number>();
  const [email, setEmail] = useState("");
  const resend = useResend(email);
  const [action, setAction] = useState<string>();
  const [issue, setIssue] = useState("");
  const [inspectionError, setInspectionError] = useState("");
  const busy = !!action;
  useEffect(() => {
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
  useEffect(() => {
    if (pending || inspectionError) return;
    let active = true;
    void postIdentity("connections", { action: "inspect", ticket }).then(({ ok, status, data }) => {
      if (!active) return;
      if (!ok && temporaryFailure(status)) {
        setInspectionError(status === 0 ? "连接中断，请检查网络后重试。" : problem(status));
        return;
      }
      if (
        !ok ||
        (data.stage !== "verify" && !data.account) ||
        (data.operation === "unlink" && data.stage === "authorize")
      )
        connectionFailure(status, data.code);
      else setPending(data);
    });
    return () => {
      active = false;
    };
  }, [ticket, pending, inspectionError]);

  function advance(action: "authorize" | "confirm" | "cancel") {
    if (busy) return;
    setAction(action);
    void connectionAction({ action, ticket });
  }
  async function verify(identifier: string, password: string) {
    if (busy) return;
    setIssue("");
    setPasswordStatus(undefined);
    setAction("password");
    const { ok, status, data } = await postIdentity("sign-in", {
      identifier,
      password,
      linkTicket: ticket,
    });
    if (ok && typeof data.location === "string") return window.location.replace(data.location);
    if (data.code === "invalid_link" || data.code === "expired_flow" || status === 409)
      return connectionFailure(status, data.code);
    setPasswordStatus(status);
    setAction(undefined);
  }

  if (inspectionError)
    return (
      <div className="auth-form">
        <AuthHeading title="暂时无法检查授权请求" icon={ShieldCheck} />
        <Issue message={inspectionError} />
        <Button className="submit-action" onClick={() => setInspectionError("")}>
          重新检查
        </Button>
        <ReturnLink />
      </div>
    );
  if (!pending)
    return (
      <p role="status" className="auth-note auth-inline">
        <Spinner />
        正在检查授权请求…
      </p>
    );
  const { stage, account, target, login, operation, connections, mail, portal } = pending;
  const unlink = operation === "unlink";
  const cancel = (
    <Button type="button" variant="secondary" disabled={busy} onClick={() => advance("cancel")}>
      {action === "cancel" && <Spinner />}取消
    </Button>
  );
  if (stage === "verify") {
    const back = () => {
      setIssue("");
      setPasswordStatus(undefined);
      setMode("methods");
      requestAnimationFrame(() => document.getElementById(`choose-${mode}`)?.focus());
    };
    const heading = (
      <AuthHeading title="验证已有账户" icon={ShieldCheck}>
        {unlink ? "要解除与 " : "要关联 "}
        <bdi>{target.label}</bdi>
        {unlink ? " 的关联，请用其他方式" : "，请先"}
        验证{portal ? "当前" : "原来的"} SEER 账户。此步骤不会注册新账户。
      </AuthHeading>
    );
    const onBusy = (value: boolean) => setAction(value ? "verify" : undefined);
    const methods = {
      linkTicket: ticket,
      disabled: busy,
      onBusy,
      onIssue: setIssue,
      outline: true,
    };
    return (
      <div className="auth-form">
        {mode === "email" ? (
          <EmailLogin
            before={heading}
            linkTicket={ticket}
            email={email}
            setEmail={setEmail}
            resend={resend}
            onBusy={onBusy}
            onBack={back}
            disabled={busy}
          />
        ) : mode === "password" ? (
          <PasswordSignIn
            heading={heading}
            submit={verify}
            identifier={identifier}
            status={passwordStatus}
            clearError={() => setPasswordStatus(undefined)}
            busy={action === "password"}
            disabled={busy}
            label="验证已有账户"
            back={(value) => {
              setIdentifier(value);
              back();
            }}
          />
        ) : (
          <>
            {heading}
            {connections
              .filter(({ id }) => id !== target.id)
              .map(({ id, label }) => (
                <MethodButton key={id} method={id} label={`使用 ${label} 继续`} {...methods} />
              ))}
            {!!window.PublicKeyCredential && !!navigator.credentials && (
              <MethodButton method="passkey" label="使用通行密钥" {...methods} />
            )}
            {mail && (
              <Button
                id="choose-email"
                variant="secondary"
                disabled={busy}
                onClick={() => {
                  setIssue("");
                  setMode("email");
                }}
              >
                使用已验证的邮箱
              </Button>
            )}
            <Button
              id="choose-password"
              disabled={busy}
              onClick={() => {
                setIssue("");
                setMode("password");
              }}
            >
              使用用户名和密码
            </Button>
            <Issue message={issue} />
          </>
        )}
        {cancel}
      </div>
    );
  }

  const authorize = stage === "authorize";
  return (
    <div className="auth-form">
      <AuthHeading
        icon={unlink ? Unlink : Link2}
        title={authorize ? `授权 ${target.label}` : unlink ? "确认解除关联" : "确认关联"}
      >
        {authorize
          ? "已验证以下 SEER 账户。请在新平台选择要关联的账号，返回后再确认。"
          : unlink
            ? "解除后，无法再用以下平台账号登录此 SEER 账户。"
            : "关联后，可以用以下平台账号登录此 SEER 账户。"}
        {!authorize && "确认后，其他设备需重新登录，应用需重新授权。"}
      </AuthHeading>
      {account && (
        <div className="account-row">
          <AccountRow identity={{ ...account, email: null }} />
        </div>
      )}
      <div className="connection-proof" data-verified={!authorize && !unlink}>
        <span className="grant-tile">
          <ConnectionMark id={target.id} />
        </span>
        <span className="account-row-content">
          <bdi>{target.label}</bdi>
          {login && (
            <small>
              <bdi>{login}</bdi>
            </small>
          )}
        </span>
        <span className="grant-badge">{authorize ? "待授权" : unlink ? "已关联" : "已验证"}</span>
      </div>
      <div className="grant-actions">
        {cancel}
        <Button
          type="button"
          variant={unlink ? "destructive" : "default"}
          disabled={busy}
          onClick={() => advance(stage)}
        >
          {action === stage && <Spinner />}
          {authorize ? `前往 ${target.label} 授权` : unlink ? "确认解除关联" : "确认关联"}
        </Button>
      </div>
    </div>
  );
}
