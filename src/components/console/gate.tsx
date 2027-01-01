"use client";
import { ArrowLeft, CircleHelp } from "lucide-react";
import { type FormEvent, type ReactNode, useEffect, useRef, useState } from "react";
import { AccountLink } from "@/components/account-link";
import { AuthField, AuthHeading } from "@/components/auth-fields";
import { Brand, ThemeToggle } from "@/components/brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { type Methods, VerificationForm } from "@/components/verification";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import type { Admin } from "./model";
import "./gate.css";

function LoginHelp() {
  return (
    <Dialog>
      <DialogTrigger type="button" className="auth-info auth-help" aria-label="登录帮助">
        <CircleHelp aria-hidden="true" />
        <span className="auth-desktop">登录帮助</span>
      </DialogTrigger>
      <DialogContent className="adm-dialog">
        <DialogHeader>
          <DialogTitle>无法进入控制台</DialogTitle>
          <DialogDescription>
            管理控制台和个人中心使用独立会话。请检查以下登录条件。
          </DialogDescription>
        </DialogHeader>
        <ul className="grid gap-3">
          <li>请连接私网，并确认账户具有平台管理员角色。加入权限组不会获得管理权限。</li>
          <li>
            请确认邮箱已验证、没有待确认的邮箱变更，且已设置密码和验证器。可用一次性密码或已绑定的安全密钥验证。一次性密码不可重复使用。
          </li>
          <li>验证后 10 分钟内，部分常规操作只需确认。高风险操作仍需单独验证。</li>
          <li>连续 30 分钟未操作，或角色、凭据发生变化后，请重新登录管理端。</li>
        </ul>
        <Button nativeButton={false} render={<AccountLink href="/account/security" />}>
          检查登录与安全
        </Button>
      </DialogContent>
    </Dialog>
  );
}

function GateFrame({ status, children }: { status?: ReactNode; children: ReactNode }) {
  return (
    <main className="adm-gate">
      <section className="adm-gate-card">
        <header className="adm-gate-bar">
          <Brand size="compact" />
          <LoginHelp />
        </header>
        {status}
        <div className="auth-content adm-gate-content">{children}</div>
      </section>
      <footer>
        <AccountLink href="/account/overview" className="auth-back">
          <ArrowLeft aria-hidden="true" />
          返回个人中心
        </AccountLink>
        <ThemeToggle />
      </footer>
    </main>
  );
}

export function SessionRetry({
  busy,
  retry,
  changed,
}: {
  busy?: boolean;
  retry: () => void;
  changed?: boolean;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus();
  }, []);
  return (
    <GateFrame>
      <header className="auth-heading">
        <h1 ref={heading} tabIndex={-1}>
          {changed ? "管理会话已切换" : "暂时无法检查权限"}
        </h1>
        <p role="status">
          {changed
            ? "请刷新页面，核对当前账户和上次操作的结果后再继续。"
            : busy
              ? "正在重新检查管理会话…"
              : "请确认已连接私网，再重新检查。恢复访问后，请先核对上次操作的结果。"}
        </p>
      </header>
      <Button className="submit-action" onClick={retry} disabled={busy}>
        {busy && <Spinner />}
        {changed ? "刷新页面" : "重新检查"}
      </Button>
    </GateFrame>
  );
}

type Challenge = Methods & { ticket: string; expiresAt: string; challenge: "totp" };
export function ManagementGate({
  code,
  unlocked,
}: {
  code: string;
  unlocked: (admin: Admin) => void;
}) {
  const [attempt, setAttempt] = useState(0);
  const [busy, lock] = useState(false);
  const [error, fail] = useState(
    code === "access_denied" ? "当前账户无法进入控制台，请使用具备管理权限的账户。" : "",
  );
  const account = useRef<HTMLInputElement>(null);
  const password = useRef<HTMLInputElement>(null);
  const [identifier, setIdentifier] = useState("");
  const [challenge, setChallenge] = useState<Challenge>();
  const [center, setCenter] = useState(code === "admin_session_required");
  const verify = center || !!challenge;
  useEffect(() => {
    if (!busy && !verify) (identifier ? password : account).current?.focus();
  }, [busy, verify, identifier]);

  function startOver() {
    setChallenge(undefined);
    setCenter(false);
    fail("");
    lock(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || verify) return;
    lock(true);
    fail("");
    try {
      const form = new FormData(event.currentTarget);
      const username = String(form.get("identifier")).trim();
      setIdentifier(username);
      const secret = String(form.get("password"));
      setAttempt((value) => value + 1);
      const pending = await api<Challenge>("admin/session/login", {
        method: "POST",
        body: { identifier: username, password: secret },
      });
      setChallenge(pending);
    } catch (error) {
      const issue = error instanceof ApiIssue ? error.detail.code : "unavailable";
      fail(
        issue === "invalid_credentials" || issue === "access_denied" || issue === "login_required"
          ? "请检查管理员账户、密码和登录权限。"
          : explain(error),
      );
    } finally {
      lock(false);
    }
  }
  return (
    <GateFrame
      status={
        <div className="adm-gate-status">
          <span className="adm-network">私网已连接</span>
          {verify && (
            <button type="button" className="auth-link" disabled={busy} onClick={startOver}>
              {center ? "使用其他管理员账户" : "返回登录"}
            </button>
          )}
        </div>
      }
    >
      <AuthHeading title={verify ? "双重验证" : "登录管理控制台"}>
        {verify ? "验证后进入管理控制台。" : "使用管理员账户登录，下一步完成双重验证。"}
      </AuthHeading>
      {verify ? (
        <VerificationForm
          key={challenge?.ticket ?? "center"}
          id="one-time"
          accept="进入管理控制台"
          methods={challenge}
          expiresAt={challenge ? Date.parse(challenge.expiresAt) : undefined}
          query={{ path: "admin/session", body: { action: "methods" } }}
          options={() => ({
            path: challenge ? "admin/session/verify" : "admin/session",
            body: { action: "options", ...(challenge && { ticket: challenge.ticket }) },
          })}
          onBusy={lock}
          onVerify={async (fields) => {
            try {
              const result = await api<Admin>(
                challenge ? "admin/session/verify" : "admin/session",
                {
                  method: "POST",
                  body: { ...(challenge && { ticket: challenge.ticket }), ...fields },
                },
              );
              unlocked(result);
            } catch (error) {
              if (
                challenge ||
                (error instanceof ApiIssue &&
                  ["login_required", "access_denied"].includes(error.detail.code))
              ) {
                startOver();
                fail(
                  fields.securityKey &&
                    error instanceof ApiIssue &&
                    error.detail.code === "invalid_code"
                    ? "安全密钥验证未通过，请重新登录。"
                    : explain(error),
                );
              } else throw error;
            }
          }}
        />
      ) : (
        <form className="auth-form" method="post" onSubmit={submit}>
          <AuthField
            ref={account}
            label="管理员账户"
            id="admin-identifier"
            name="identifier"
            defaultValue={identifier}
            onChange={() => fail("")}
            autoComplete="username"
            placeholder="用户名或邮箱"
            required
            maxLength={254}
            disabled={busy}
          />
          <AuthField
            key={attempt}
            ref={password}
            label="密码"
            id="admin-password"
            invalid={!!error}
            aria-describedby={error ? "admin-signin-error" : undefined}
            onChange={() => fail("")}
            name="password"
            type="password"
            autoComplete="current-password"
            placeholder="请输入密码"
            required
            maxLength={128}
            disabled={busy}
          />
          {error && (
            <div id="admin-signin-error">
              <Notice danger message={error} />
            </div>
          )}
          <Button type="submit" className="submit-action" size="lg" disabled={busy}>
            {busy && <Spinner />}
            继续验证
          </Button>
        </form>
      )}
    </GateFrame>
  );
}
