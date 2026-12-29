"use client";

import { Info } from "lucide-react";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "@/components/identity-ui";
import { Status } from "@/components/status";
import { AuthField, AuthHeading, UsernameField } from "./auth-fields";

type Kind = "github" | "loading" | "invalid" | "verify" | "change" | "reset";
export function ConfirmLink({
  reset = false,
  github = false,
}: {
  reset?: boolean;
  github?: boolean;
}) {
  const proof = useRef<string | null>(null);
  const [handle, setHandle] = useState("");
  const generation = useRef(0);
  const [resume, setResume] = useState<{ flow: string; appName: string }>();
  const [kind, setKind] = useState<Kind>("loading");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [complete, setComplete] = useState(false);
  useEffect(() => {
    function readLink() {
      // Opening a second email in the same tab can be a fragment-only
      // navigation. Drop the first proof and ignore its pending response.
      const version = ++generation.current;
      proof.current = null;
      setKind("loading");
      setComplete(false);
      setResume(undefined);
      setError("");
      setHandle("");
      setBusy(false);
      const params = new URLSearchParams(window.location.hash.slice(1));
      window.history.replaceState(window.history.state, "", window.location.pathname);
      const token = params.get("token");
      if (params.size !== 1 || !token || !/^[\w-]{43}$/.test(token)) {
        setKind("invalid");
        return;
      }
      proof.current = token;
      if (github) {
        setKind("github");
        return;
      }
      void postIdentity("inspect-email", { token }).then(({ ok, status, data }) => {
        if (version !== generation.current) return;
        if (ok && (reset ? data.kind === "reset" : ["change", "verify"].includes(data.kind))) {
          setHandle(data.username ?? "");
          if (
            typeof data.flow === "string" &&
            /^[\w-]{24}$/.test(data.flow) &&
            typeof data.appName === "string"
          )
            setResume({ flow: data.flow, appName: data.appName });
          setKind(data.kind);
        } else {
          proof.current = null;
          if (!ok && status !== 400) setError(problem(status));
          setKind("invalid");
        }
      });
    }
    function forget() {
      generation.current++;
      proof.current = null;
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
  }, [reset, github]);
  const change = kind === "change";
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || !proof.current) return;
    const version = generation.current;
    const form = event.currentTarget;
    setError("");
    const data = new FormData(form);
    if (!github && !change && data.get("password") !== data.get("confirmPassword")) {
      setError("两次输入的密码不一致，请重新输入。");
      document.getElementById("confirm-password")?.focus();
      return;
    }
    data.delete("confirmPassword");
    setBusy(true);
    const action = github
      ? "github/confirm"
      : change
        ? "confirm-change"
        : reset
          ? "reset-password"
          : "verify-email";
    const res = await postIdentity(action, {
      token: proof.current,
      ...Object.fromEntries(data),
    });
    if (version !== generation.current) return;
    form.reset();
    if (res.ok) {
      proof.current = null;
      if (reset) {
        window.location.replace(`/sign-in?mode=password${resume ? `&flow=${resume.flow}` : ""}`);
        return;
      }
      setComplete(true);
    } else if (res.data.code === "username_unavailable") {
      setError("用户名已被使用，请换一个。");
    } else if (res.data.code === "invalid_link") {
      proof.current = null;
      setKind("invalid");
    } else setError(problem(res.status));
    setBusy(false);
  }
  if (kind === "loading")
    return (
      <p role="status" className="text-center text-sm text-muted-foreground">
        正在检查链接…
      </p>
    );
  if (kind === "invalid")
    return (
      <>
        <Status title={error ? "暂时无法确认链接" : "链接已失效"} warning>
          {error || "链接可能已过期或已使用。请打开最新邮件中的完整链接，或重新申请。"}
        </Status>
        <ReturnLink
          label={github ? "返回登录与安全" : reset ? "重新申请重置链接" : "前往注册"}
          href={github ? "/account/security" : reset ? "/forgot-password" : "/sign-up"}
        />
        <ReturnLink />
      </>
    );
  if (complete && github)
    return (
      <>
        <Status title="GitHub 已关联">下次可以使用这个 GitHub 账户登录。</Status>
        <ReturnLink label="返回登录与安全" href="/account/security" />
      </>
    );
  const back = resume ? `/sign-in?flow=${resume.flow}` : "/sign-in";
  if (complete)
    return (
      <>
        <Status title={change ? "邮箱已更新" : "账户已创建"}>
          {change ? "请使用已有登录方式重新登录。" : "邮箱已确认。你可以使用用户名或邮箱登录。"}
        </Status>
        <ReturnLink href={back} label={resume ? `登录并继续前往 ${resume.appName}` : "前往登录"} />
      </>
    );
  const secret = reset ? "新密码" : "密码";
  return (
    <form method="post" onSubmit={submit} className="auth-form">
      {kind === "verify" && <span className="grant-badge self-center">确认链接有效</span>}
      <AuthHeading
        title={
          github ? "确认关联 GitHub" : change ? "确认新邮箱" : reset ? "设置新密码" : "设置登录密码"
        }
      >
        {github
          ? "仅在你本人刚刚授权 GitHub 时，用发起关联的浏览器确认。关联后其他设备需重新登录，应用需重新授权。"
          : change
            ? "仅在你本人申请更换邮箱时确认。确认后，所有设备都会退出登录。"
            : reset
              ? "保存后，请用新密码重新登录 SEER。"
              : "确认用户名并设置密码，即可完成注册。"}
      </AuthHeading>
      {kind === "verify" && (
        <UsernameField
          hint={null}
          id="activation-username"
          value={handle}
          onChange={(e) => setHandle(e.target.value)}
          disabled={busy}
        />
      )}
      {!change && !github && (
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
            name="confirmPassword"
            autoComplete="new-password"
            minLength={12}
            maxLength={128}
            required
            disabled={busy}
          />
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
      <Issue message={error} />
      <Submit
        label={github ? "确认关联" : change ? "确认更换邮箱" : reset ? "保存新密码" : "创建账户"}
        busy={busy}
      />
      <ReturnLink href={back} />
    </form>
  );
}
