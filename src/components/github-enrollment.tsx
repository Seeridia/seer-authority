"use client";

import { ArrowLeft, Link2 } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { AuthHeading, UsernameField } from "./auth-fields";
import { AccountInfo } from "./auth-info";
import { AccountRow } from "./authorization-card";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { MethodButton } from "./login-methods";
import { PasswordSignIn } from "./password-sign-in";
import { Status } from "./status";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Verified = { login: string | null; account: DisplayStep["identity"] | null };

export function GithubEnrollment({ ticket, mail }: { ticket: string; mail: boolean }) {
  const [pending, setPending] = useState<Verified>();
  const [join, setJoin] = useState(false);
  const [action, setAction] = useState<string>();
  const [username, setUsername] = useState("");
  const [taken, setTaken] = useState(false);
  const [error, setError] = useState("");
  const [fatal, setFatal] = useState("");
  const held = useRef(false);
  const busy = !!action;
  useEffect(() => {
    let active = true;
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
    method: "signup" | "associate" | "cancel" | "sign-in",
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
      window.location.replace(
        method === "signup" && destination === "/account/overview"
          ? "/account/overview?welcome=1"
          : destination,
      );
      return;
    }
    if (result.data.code === "username_unavailable") setTaken(true);
    else if (result.data.code === "invalid_link" || result.data.code === "expired_flow")
      setFatal("这次授权已失效或账户已关联，请重新登录。");
    else if (result.status === 401) setError("邮箱、用户名或密码不正确。");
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
  const proof = (
    <div className="account-row github-proof">
      <span aria-hidden="true" className="github-mark" />
      <span className="account-row-content">
        {pending.login ? `@${pending.login}` : "GitHub 账户"}
        <small>GitHub</small>
      </span>
      <span className="grant-badge">已验证</span>
    </div>
  );
  if (pending.account)
    return (
      <div className="auth-form">
        <AuthHeading title="关联这两个账户？">
          以后可以用此 GitHub 身份登录下面的 SEER 账户。
        </AuthHeading>
        {proof}
        <Link2 size={20} className="self-center text-primary" aria-hidden="true" />
        <div className="account-row">
          <AccountRow identity={pending.account} />
        </div>
        <Issue message={error} />
        <Button className="submit-action" disabled={busy} onClick={() => void send("associate")}>
          {action === "associate" && <Spinner />}确认关联
        </Button>
        <button type="button" className="auth-back" disabled={busy} onClick={cancel}>
          取消
        </button>
      </div>
    );
  if (join)
    return (
      <div className="auth-form">
        <AuthHeading title="先登录已有账户">确认你拥有这个账户后，再关联 GitHub。</AuthHeading>
        {proof}
        <PasswordSignIn
          submit={(identifier, password) => void send("sign-in", { identifier, password })}
          error={error}
          busy={action === "sign-in"}
          disabled={busy}
          label="登录并继续"
          forgot={mail ? "/forgot-password" : undefined}
        />
        <MethodButton
          method="passkey"
          githubTicket={ticket}
          label="使用通行密钥"
          disabled={busy}
          onIssue={setError}
          onBusy={(value) => setAction(value ? "passkey" : undefined)}
          outline
        />
        <button
          type="button"
          className="auth-link"
          disabled={busy}
          onClick={() => {
            setError("");
            setJoin(false);
          }}
        >
          取消关联
        </button>
      </div>
    );
  const alternative = `${username.slice(0, 26)}_001`;
  return (
    <form
      className="auth-form"
      method="post"
      onSubmit={(e) => {
        e.preventDefault();
        void send("signup", { username });
      }}
    >
      <AuthHeading title="选一个用户名">用 GitHub 登录，无需设置密码。</AuthHeading>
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
      <p className="auth-terms">
        继续即表示你同意
        <AccountInfo topic="terms" />
        并已阅读
        <AccountInfo topic="privacy" />。
      </p>
      <button
        type="button"
        className="auth-link"
        disabled={busy}
        onClick={() => {
          setError("");
          setJoin(true);
        }}
      >
        已有 SEER 账户？去关联
      </button>
      <button type="button" className="auth-back" disabled={busy} onClick={cancel}>
        <ArrowLeft size={15} aria-hidden="true" />
        返回登录
      </button>
    </form>
  );
}
