"use client";

import { ArrowLeft } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { CreatedAccount } from "./auth-created";
import { EmailLogin } from "./auth-email";
import { AuthHeading, UsernameField } from "./auth-fields";
import { RegistrationTerms } from "./auth-info";
import { AccountRow } from "./authorization-card";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { MethodButton } from "./login-methods";
import { PasswordSignIn } from "./password-sign-in";
import { Status } from "./status";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Verified = { appName?: string; login: string | null; account: DisplayStep["identity"] | null };

export function GithubEnrollment({ ticket, mail }: { ticket: string; mail: boolean }) {
  const [pending, setPending] = useState<Verified>();
  const [join, setJoin] = useState<"email" | "password">();
  const [passkey, setPasskey] = useState(false);
  const [created, setCreated] = useState("");
  const [action, setAction] = useState<string>();
  const [username, setUsername] = useState("");
  const [taken, setTaken] = useState(false);
  const [error, setError] = useState("");
  const [fatal, setFatal] = useState("");
  const held = useRef(false);
  const busy = !!action;
  useEffect(() => {
    let active = true;
    setPasskey(!!window.PublicKeyCredential && !!navigator.credentials);
    const restore = (event: PageTransitionEvent) => {
      if (event.persisted) window.location.reload();
    };
    window.addEventListener("pageshow", restore);
    void postIdentity("github/pending", { ticket }).then(({ ok, status, data }) => {
      if (!active) return;
      if (!ok)
        setFatal(
          status === 400 || status === 403
            ? "验证已失效，请重新使用 GitHub 登录。"
            : problem(status),
        );
      else setPending(data);
    });
    return () => {
      active = false;
      window.removeEventListener("pageshow", restore);
    };
  }, [ticket]);
  async function send(
    method: "signup" | "associate" | "cancel" | "back" | "sign-in",
    payload: Record<string, string> = {},
  ) {
    if (held.current || busy) return;
    held.current = true;
    setAction(method);
    setError("");
    setTaken(false);
    const result =
      method === "sign-in"
        ? await postIdentity(method, { githubTicket: ticket, ...payload })
        : await postIdentity(`github/${method}`, { ticket, ...payload });
    if (result.ok && typeof result.data.location === "string") {
      const destination = result.data.location;
      if (method === "signup")
        setCreated(
          destination === "/account/overview" ? "/account/overview?welcome=1" : destination,
        );
      else window.location.replace(destination);
      return;
    }
    if (result.data.code === "username_unavailable") setTaken(true);
    else if (result.data.code === "invalid_link" || result.data.code === "expired_flow")
      setFatal("授权已失效或账户已关联，请重新登录。");
    else if (result.status === 401) setError("登录失败，请核对账户和密码。");
    else setError(problem(result.status));
    setAction(undefined);
    held.current = false;
  }
  const cancel = () => void send("cancel");
  if (fatal)
    return (
      <>
        <Status title="无法继续 GitHub 登录" warning>
          {fatal}
        </Status>
        <ReturnLink />
      </>
    );
  if (!pending)
    return (
      <p role="status" className="auth-note auth-inline">
        <Spinner />
        正在确认 GitHub 身份…
      </p>
    );
  if (created) return <CreatedAccount destination={created} appName={pending.appName} />;
  const handle = pending.login ? `@${pending.login}` : "GitHub 账户";
  const proof = (
    <div className="github-proof" data-verified={!join}>
      <span className="grant-tile">
        <span aria-hidden="true" className="github-mark" />
      </span>
      <span className="account-row-content">
        {handle}
        {join ? <small>待关联</small> : <small className="auth-desktop">GitHub</small>}
      </span>
      {!join && <span className="grant-badge">已验证</span>}
    </div>
  );
  if (pending.account)
    return (
      <div className="auth-form">
        <AuthHeading title={`将 GitHub 关联到「${pending.account.name}」？`}>
          以后可以用 <bdi>{handle}</bdi> 登录此账户。其他设备需重新登录，应用需重新授权。
        </AuthHeading>
        <div className="account-row">
          <AccountRow identity={pending.account} />
        </div>
        <Issue message={error} />
        <div className="grant-actions">
          <Button variant="outline" disabled={busy} onClick={() => void send("back")}>
            取消
          </Button>
          <Button disabled={busy} onClick={() => void send("associate")}>
            {action === "associate" && <Spinner />}确认关联
          </Button>
        </div>
      </div>
    );
  if (join) {
    const back = () => {
      setError("");
      setJoin(undefined);
    };
    const before = (
      <>
        <AuthHeading title="关联 GitHub">先验证已有的 SEER 账户，再确认关联。</AuthHeading>
        {proof}
      </>
    );
    const after = (
      <>
        {mail && (
          <button
            type="button"
            disabled={busy}
            className="auth-link"
            onClick={() => {
              setError("");
              setJoin(join === "password" ? "email" : "password");
            }}
          >
            {join === "password" ? "使用已验证的邮箱登录" : "使用用户名和密码"}
          </button>
        )}
        {join === "email" && <Issue message={error} />}
        {passkey && (
          <MethodButton
            method="passkey"
            githubTicket={ticket}
            label="使用通行密钥"
            disabled={busy}
            onIssue={setError}
            onBusy={(value) => setAction(value ? "passkey" : undefined)}
            outline
          />
        )}
        <button type="button" className="auth-link" disabled={busy} onClick={back}>
          取消
        </button>
      </>
    );
    if (join === "email")
      return (
        <EmailLogin
          githubTicket={ticket}
          before={before}
          after={after}
          onBack={back}
          disabled={busy}
          onBusy={(value) => setAction(value ? "email" : undefined)}
        />
      );
    return (
      <div className="auth-form">
        {before}
        <PasswordSignIn
          submit={(identifier, password) => void send("sign-in", { identifier, password })}
          error={error}
          busy={action === "sign-in"}
          disabled={busy}
          label="验证已有账户"
          forgot={mail ? "/forgot-password" : undefined}
        />
        {after}
      </div>
    );
  }
  const alternative = `${username.slice(0, 26)}_001`;
  return (
    <form
      className="auth-form github-enrollment"
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        void send("signup", { username });
      }}
    >
      <AuthHeading title="设置用户名">
        <span className="auth-desktop">GitHub 已验证。创建账户后，可用 GitHub 登录。</span>
        <span className="auth-mobile">已通过 GitHub 验证。</span>
      </AuthHeading>
      {proof}
      <UsernameField
        disabled={busy}
        value={username}
        onChange={(e) => {
          setUsername(e.target.value);
          setTaken(false);
        }}
        invalid={taken}
        {...(taken
          ? {
              hint: (
                <span role="alert" className="text-destructive">
                  该用户名已被使用。试试{" "}
                  <button
                    className="auth-link"
                    type="button"
                    onClick={() => {
                      setUsername(alternative);
                      setTaken(false);
                    }}
                  >
                    {alternative}
                  </button>
                </span>
              ),
            }
          : {})}
      />
      <Issue message={error} />
      <Submit busy={action === "signup"} disabled={busy} label="创建账户" />
      <button
        type="button"
        className="auth-link"
        disabled={busy}
        onClick={() => {
          setError("");
          setJoin(mail ? "email" : "password");
        }}
      >
        <span className="auth-desktop">已有 SEER 账户？关联 GitHub</span>
        <span className="auth-mobile">关联已有账户</span>
      </button>
      <RegistrationTerms />
      <button type="button" className="auth-back" disabled={busy} onClick={cancel}>
        <ArrowLeft size={15} aria-hidden="true" />
        返回登录
      </button>
    </form>
  );
}
