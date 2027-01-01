"use client";

import { Info, LockKeyhole, Mail } from "lucide-react";
import { type FormEvent, useCallback, useEffect, useRef, useState } from "react";
import {
  Issue,
  postIdentity,
  problem,
  ReturnLink,
  Submit,
  temporaryFailure,
} from "@/components/identity-ui";
import { Status } from "@/components/status";
import { AuthField, AuthHeading, UsernameField } from "./auth-fields";
import { RegistrationTerms } from "./auth-info";
import { mailContinuation, mailProof } from "./auth-mail-link";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Kind = "loading" | "invalid" | "unavailable" | "verify" | "change" | "reset";
export function ConfirmLink({ reset = false }: { reset?: boolean }) {
  const proof = useRef<string | null>(null);
  const [handle, setHandle] = useState("");
  const generation = useRef(0);
  const [resume, setResume] = useState<{ flow: string; appName: string }>();
  const [kind, setKind] = useState<Kind>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [result, setResult] = useState<"complete" | "expired">();
  const [field, setField] = useState<"username" | "password">();
  const outcome = useRef<HTMLDivElement>(null);
  const inspect = useCallback(async () => {
    const token = proof.current;
    if (!token) return;
    const version = ++generation.current;
    setKind("loading");
    setError("");
    const { ok, status, data } = await postIdentity("inspect-email", { token });
    if (version !== generation.current) return;
    if (ok && (reset ? data.kind === "reset" : ["change", "verify"].includes(data.kind))) {
      setHandle(data.username ?? "");
      setResume(mailContinuation(data));
      setKind(data.kind);
    } else if (!ok && temporaryFailure(status)) {
      setError(status === 0 ? "连接中断，请检查网络后重试。" : problem(status));
      setKind("unavailable");
    } else {
      proof.current = null;
      setKind("invalid");
    }
  }, [reset]);
  useEffect(() => {
    if (kind === "invalid" || kind === "unavailable" || result) outcome.current?.focus();
  }, [kind, result]);
  useEffect(() => {
    function readLink() {
      // Opening a second email in the same tab can be a fragment-only
      // navigation. Drop the first proof and ignore its pending response.
      generation.current++;
      proof.current = mailProof(window.location.hash);
      window.history.replaceState(window.history.state, "", window.location.pathname);
      setResult(undefined);
      setResume(undefined);
      setError("");
      setField(undefined);
      setHandle("");
      setBusy(false);
      if (proof.current) void inspect();
      else setKind("invalid");
    }
    function forget() {
      generation.current++;
      proof.current = null;
      setResume(undefined);
      setResult(undefined);
      setHandle("");
      setError("");
      setKind("invalid");
      setBusy(false);
    }
    if (generation.current === 0) readLink();
    window.addEventListener("hashchange", readLink);
    window.addEventListener("pagehide", forget);
    return () => {
      window.removeEventListener("hashchange", readLink);
      window.removeEventListener("pagehide", forget);
    };
  }, [inspect]);
  const change = kind === "change";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !proof.current) return;
    const version = generation.current;
    const form = event.currentTarget;
    setError("");
    setField(undefined);
    const data = new FormData(form);
    if (!change && data.get("password") !== data.get("confirmPassword")) {
      setField("password");
      setError("两次输入的密码不一致，请重新输入。");
      document.getElementById("confirm-password")?.focus();
      return;
    }
    data.delete("confirmPassword");
    setBusy(true);
    const action = change ? "confirm-change" : reset ? "reset-password" : "verify-email";
    const res = await postIdentity(action, {
      token: proof.current,
      ...Object.fromEntries(data),
    });
    if (version !== generation.current) return;
    if (res.ok) {
      form.reset();
      proof.current = null;
      if (reset) {
        window.location.replace(`/sign-in?mode=password${resume ? `&flow=${resume.flow}` : ""}`);
        return;
      }
      setResult("complete");
    } else if (res.data.code === "username_unavailable") {
      setField("username");
      setError("用户名已被使用，请换一个。");
      requestAnimationFrame(() => document.getElementById("activation-username")?.focus());
    } else if (res.data.code === "invalid_link") {
      proof.current = null;
      setResult("expired");
    } else setError(problem(res.status));
    setBusy(false);
  }
  const suffix = resume ? `?flow=${resume.flow}` : "";
  const back = `/sign-in${suffix}`;
  if (kind === "loading")
    return (
      <p role="status" className="auth-note auth-inline">
        <Spinner />
        正在检查链接…
      </p>
    );
  if (kind === "invalid" || kind === "unavailable" || result === "expired")
    return (
      <>
        <div role="alert" tabIndex={-1} ref={outcome}>
          <Status title={kind === "unavailable" ? "暂时无法确认链接" : "链接已失效"} warning>
            {error || "链接可能已过期或已使用。请打开最新邮件中的完整链接，或重新申请。"}
          </Status>
        </div>
        {kind === "unavailable" ? (
          <Button className="submit-action" onClick={() => void inspect()}>
            重新检查链接
          </Button>
        ) : reset ? (
          <ReturnLink label="重新申请重置链接" href={`/forgot-password${suffix}`} />
        ) : (
          <>
            {!change && <ReturnLink label="前往注册" href={`/sign-up${suffix}`} />}
            {kind !== "verify" && <ReturnLink label="返回登录与安全" href="/account/security" />}
          </>
        )}
        <ReturnLink href={back} />
      </>
    );
  if (result === "complete")
    return (
      <>
        <div role="status" tabIndex={-1} ref={outcome}>
          <Status title={change ? "邮箱已更新" : "账户已创建"}>
            {change ? "请使用已有登录方式重新登录。" : "邮箱已确认。你可以使用用户名或邮箱登录。"}
          </Status>
        </div>
        <ReturnLink href={back} label={resume ? `登录并继续前往 ${resume.appName}` : "前往登录"} />
      </>
    );
  const secret = reset ? "新密码" : "密码";
  const fieldError = field && (
    <div id="link-error" className="auth-field-error">
      <Issue message={error} />
    </div>
  );
  return (
    <form
      method="post"
      onSubmit={submit}
      className="auth-form"
      onInput={(event) => {
        if (
          field &&
          event.target instanceof HTMLInputElement &&
          (field === "username") !== (event.target.name === "username")
        )
          return;
        setError("");
        setField(undefined);
      }}
    >
      <AuthHeading
        icon={change ? Mail : LockKeyhole}
        title={change ? "确认新邮箱" : reset ? "设置新密码" : "设置登录密码"}
      >
        {resume && (
          <span className="block">
            继续登录 <bdi>{resume.appName}</bdi>
          </span>
        )}
        {change
          ? "仅在你本人申请更换邮箱时确认。确认后，所有设备都会退出登录。"
          : reset
            ? "保存后，请用新密码重新登录 SEER。"
            : "确认用户名并设置密码，即可完成注册。"}
      </AuthHeading>
      {kind === "verify" && (
        <UsernameField
          invalid={field === "username"}
          aria-describedby={field === "username" ? "link-error" : "activation-username-hint"}
          id="activation-username"
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
          disabled={busy}
        />
      )}
      {field === "username" && fieldError}
      {!change && (
        <>
          <AuthField
            type="password"
            label={secret}
            placeholder={`输入${secret}`}
            id="new-password"
            name="password"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            disabled={busy}
            hint="使用 12–128 个字符。"
          />
          <AuthField
            type="password"
            label="再输入一次"
            placeholder={`再次输入${secret}`}
            id="confirm-password"
            invalid={field === "password"}
            aria-describedby={field === "password" ? "link-error" : undefined}
            name="confirmPassword"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            disabled={busy}
          />
          {field === "password" && fieldError}
          {reset && (
            <div className="mail-tip">
              <Info size={18} aria-hidden="true" />
              <div>
                所有设备都会退出登录<p>应用需重新授权，双重验证设置会保留。</p>
              </div>
            </div>
          )}
        </>
      )}
      {!field && <Issue message={error} />}
      {kind === "verify" && <RegistrationTerms />}
      <Submit label={change ? "确认更换邮箱" : reset ? "保存新密码" : "创建账户"} busy={busy} />
      <ReturnLink href={back} />
    </form>
  );
}
