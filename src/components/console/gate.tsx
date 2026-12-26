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
import { Brand, ThemeToggle } from "@/components/brand";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "@/components/ui/input-otp";
import { Spinner } from "@/components/ui/spinner";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import type { Admin } from "./model";
import "./gate.css";
export function OneTime({
  busy,
  value,
  change,
}: {
  busy: boolean;
  value: string;
  change: (v: string) => void;
}) {
  return (
    <Field>
      <FieldLabel htmlFor="one-time">验证器动态码</FieldLabel>
      <InputOTP
        id="one-time"
        autoComplete="one-time-code"
        maxLength={6}
        pattern="^[0-9]*$"
        inputMode="numeric"
        disabled={busy}
        value={value}
        onChange={change}
        pasteTransformer={(t) => t.replace(/\s/g, "")}
      >
        <InputOTPGroup>
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <InputOTPSlot index={i} key={i} />
          ))}
        </InputOTPGroup>
      </InputOTP>
      <FieldDescription>请输入验证器中未使用过的六位动态码。</FieldDescription>
    </Field>
  );
}
type Challenge = { ticket: string; expiresAt: string; challenge: "totp" };
export function ManagementGate({
  code,
  unlocked,
}: {
  code: string;
  unlocked: (admin: Admin) => void;
}) {
  const [otp, setOtp] = useState("");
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
    setOtp("");
    setChallenge(undefined);
    setCenter(false);
    fail("");
    setShow(false);
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || (verify && otp.length !== 6)) return;
    lock(true);
    fail("");
    try {
      if (verify) {
        const result = await api<Admin>(challenge ? "admin/session/verify" : "admin/session", {
          method: "POST",
          body: challenge ? { ticket: challenge.ticket, code: otp } : { code: otp },
        });
        unlocked(result);
        return;
      }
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
      requestAnimationFrame(() => document.getElementById("one-time")?.focus());
    } catch (error) {
      const issue = error instanceof ApiIssue ? error.detail.code : "unavailable";
      if (challenge || issue === "login_required" || issue === "access_denied") startOver();
      fail(
        issue === "invalid_credentials" || issue === "access_denied" || issue === "login_required"
          ? "请检查管理员账户、密码和登录权限。"
          : explain(error),
      );
      setOtp("");
    } finally {
      lock(false);
    }
  }
  return (
    <main className="adm-gate">
      <div className="adm-gate-art" aria-hidden="true" />
      <div className="adm-gate-body">
        <header>
          <a href="/account/overview" className="adm-wide">
            <ArrowLeft />
            返回个人中心
          </a>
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
            <p>验证后 10 分钟内，常规配置只需确认。高风险操作仍需单独验证。</p>
          ) : (
            <p className="adm-narrow">使用管理员账户登录，然后在验证器中确认身份。</p>
          )}
          <form method="post" onSubmit={submit} key={verify ? "totp" : "password"}>
            {verify ? (
              <OneTime busy={busy} value={otp} change={setOtp} />
            ) : (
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
            )}
            {error && <Notice danger message={error} />}
            <Button type="submit" size="lg" disabled={busy || (verify && otp.length !== 6)}>
              {busy && <Spinner />}
              {verify ? "进入管理控制台" : "继续验证"}
            </Button>
          </form>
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
          <a href="/account/overview" className="adm-narrow">
            <ArrowLeft />
            返回个人中心
          </a>
        </footer>
      </div>
      <Dialog open={help} onOpenChange={setHelp}>
        <DialogContent className="adm-dialog">
          <DialogHeader>
            <DialogTitle>无法进入控制台</DialogTitle>
            <DialogDescription>
              请检查网络、账户和验证器。管理会话与个人中心分开管理。
            </DialogDescription>
          </DialogHeader>
          <ul className="grid gap-3">
            <li>请从私有网络访问，并确认账户已获平台管理员角色。用户组只控制应用访问。</li>
            <li>
              确认账户邮箱已验证，且已设置密码和验证器。动态码不可重复使用，请校准设备时间后重试。
            </li>
            <li>长时间未操作、角色或凭据发生变化时，请重新登录管理端。</li>
          </ul>
          <Button nativeButton={false} render={<a href="/account/security" />}>
            检查登录与安全
          </Button>
        </DialogContent>
      </Dialog>
    </main>
  );
}
