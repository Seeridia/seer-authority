"use client";
import {
  ArrowLeft,
  CircleHelp,
  Eye,
  EyeOff,
  LockKeyhole,
  Network,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { type FormEvent, useState } from "react";
import { AccountLink } from "@/components/account-link";
import { Brand, ThemeToggle } from "@/components/brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { Spinner } from "@/components/ui/spinner";
import { type Methods, VerificationForm } from "@/components/verification";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import type { Admin } from "./model";
import "./gate.css";

type Challenge = Methods & { ticket: string; expiresAt: string; challenge: "totp" };
export function ManagementGate({
  code,
  unlocked,
}: {
  code: string;
  unlocked: (admin: Admin) => void;
}) {
  const [show, setShow] = useState(false);
  const [busy, lock] = useState(false);
  const [help, setHelp] = useState(false);
  const [error, fail] = useState(
    code === "access_denied" ? "当前账户无法进入控制台，请使用具备管理权限的账户。" : "",
  );
  const [challenge, setChallenge] = useState<Challenge>();
  const [center, setCenter] = useState(code === "admin_session_required");
  const verify = center || !!challenge;
  function startOver() {
    setChallenge(undefined);
    setCenter(false);
    fail("");
    setShow(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || verify) return;
    lock(true);
    fail("");
    try {
      const form = new FormData(event.currentTarget);
      const identifier = String(form.get("identifier")).trim();
      const password = String(form.get("password"));
      event.currentTarget.reset();
      setShow(false);
      const pending = await api<Challenge>("admin/session/login", {
        method: "POST",
        body: { identifier, password },
      });
      setChallenge(pending);
    } catch (error) {
      const issue = error instanceof ApiIssue ? error.detail.code : "unavailable";
      if (challenge || issue === "login_required" || issue === "access_denied") startOver();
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
    <main className="adm-gate">
      <div className="adm-gate-art" aria-hidden="true" />
      <div className="adm-gate-body">
        <header>
          <AccountLink href="/account/overview" className="adm-wide">
            <ArrowLeft />
            返回个人中心
          </AccountLink>
          <span className="adm-narrow">
            <Brand size="compact" />
          </span>
          <ThemeToggle />
        </header>
        <section>
          <div className="adm-gate-banner" aria-hidden="true" />
          <div className="adm-wide adm-gate-logo">
            <Brand size="full" />
          </div>
          <div className="adm-between">
            <h1>{verify ? "验证管理员身份" : "登录管理控制台"}</h1>
            <span className="adm-network">
              <Network />
              私有网络
            </span>
          </div>
          {verify ? (
            <p>验证后 10 分钟内，部分常规操作只需确认。高风险操作仍需单独验证。</p>
          ) : (
            <p className="adm-narrow">使用管理员账户登录，然后完成双重验证。</p>
          )}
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
            <form method="post" onSubmit={submit}>
              <FieldGroup>
                <Field>
                  <FieldLabel htmlFor="admin-identifier">管理员账户</FieldLabel>
                  <InputGroup className="adm-gate-input">
                    <InputGroupAddon>
                      <UserRound />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="admin-identifier"
                      name="identifier"
                      autoComplete="username"
                      autoCapitalize="none"
                      spellCheck={false}
                      placeholder="用户名或邮箱"
                      required
                      maxLength={254}
                      disabled={busy}
                    />
                  </InputGroup>
                </Field>
                <Field>
                  <FieldLabel htmlFor="admin-password">密码</FieldLabel>
                  <InputGroup className="adm-gate-input">
                    <InputGroupAddon>
                      <LockKeyhole />
                    </InputGroupAddon>
                    <InputGroupInput
                      id="admin-password"
                      name="password"
                      type={show ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      maxLength={128}
                      disabled={busy}
                    />
                    <InputGroupAddon align="inline-end">
                      <InputGroupButton
                        size="icon-sm"
                        onClick={() => setShow(!show)}
                        aria-label={show ? "隐藏密码" : "显示密码"}
                        aria-pressed={show}
                      >
                        {show ? <EyeOff /> : <Eye />}
                      </InputGroupButton>
                    </InputGroupAddon>
                  </InputGroup>
                </Field>
              </FieldGroup>
              {error && <Notice danger message={error} />}
              <Button type="submit" size="lg" disabled={busy}>
                {busy && <Spinner />}
                继续验证
              </Button>
            </form>
          )}
          <div className="adm-gate-links">
            {verify && (
              <button type="button" disabled={busy} onClick={startOver}>
                <ArrowLeft />
                {center ? "使用其他管理员账户" : "返回登录"}
              </button>
            )}
            <button type="button" onClick={() => setHelp(true)}>
              <CircleHelp />
              无法进入控制台
            </button>
          </div>
        </section>
        <footer>
          <span className="adm-wide">
            <ShieldCheck />
            本次登录只对管理控制台生效
          </span>
          <AccountLink href="/account/overview" className="adm-narrow">
            <ArrowLeft />
            返回个人中心
          </AccountLink>
        </footer>
      </div>
      <Dialog open={help} onOpenChange={setHelp}>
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
            <li>连续 30 分钟未操作，或角色、凭据发生变化后，请重新登录管理端。</li>
          </ul>
          <Button nativeButton={false} render={<AccountLink href="/account/security" />}>
            检查登录与安全
          </Button>
        </DialogContent>
      </Dialog>
    </main>
  );
}
