"use client";
import { Copy, Download } from "lucide-react";
import Image from "next/image";
import { type FormEvent, useEffect, useRef, useState } from "react";
import { AuthField } from "./auth-fields";
import { Issue, postIdentity, problem, ReturnLink, Submit } from "./identity-ui";
import { PersonalTask, usePersonalProof } from "./personal-proof";
import { Icon, Task, TaskActions } from "./portal/common";
import type { Profile } from "./portal/sections";
import { Button } from "./ui/button";
import { Checkbox } from "./ui/checkbox";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { InputOTP, InputOTPGroup, InputOTPSlot } from "./ui/input-otp";
import { VerificationIssue } from "./verification";

type Mode = "factor" | "recover" | "codes";
type Props = {
  mode: Mode;
  returnTo?: string;
  profile?: Profile;
  back?: () => void;
  onCodes?: (saving: boolean) => void;
};
type Enrollment = { id: string; key: string; qr: string; expiresAt: number };
const titles = {
  factor: "设置验证器",
  recover: "找回验证器",
  codes: "更新恢复码",
};
const actions = {
  factor: "factor/start",
  recover: "factor/recover",
  codes: "factor/codes",
};
const instructions = {
  factor:
    "请准备好身份验证器应用。启用后，所有设备需重新登录，应用需重新授权。更换时，原验证器和恢复码将失效。",
  recover:
    "需要当前密码和一枚未使用的恢复码。开始恢复后，旧验证器会停用，所有设备会退出登录，应用需重新授权。",
  codes: "生成新恢复码后，旧恢复码全部失效，其他设备需重新登录，应用需重新授权。",
};
const submitLabels = {
  factor: "生成二维码",
  recover: "设置新验证器",
  codes: "生成新恢复码",
};

function BackupCodes({
  codes,
  updated,
  recovery,
}: {
  codes: string[];
  updated: boolean;
  recovery: boolean;
}) {
  const [saved, setSaved] = useState(false);
  const [notice, setNotice] = useState("");
  const message =
    "每枚只能用一次。请在 5 分钟内妥善保存，与验证器分开存放。超时或离开本页后将无法再次查看。";
  async function copy() {
    try {
      await navigator.clipboard.writeText(codes.join("\n"));
      setNotice("恢复码已复制。请保存后清除剪贴板。");
    } catch {
      setNotice("无法访问剪贴板，请手动复制或下载文件。");
    }
  }
  function download() {
    const url = URL.createObjectURL(
      new Blob([codes.join("\n")], { type: "text/plain;charset=utf-8" }),
    );
    const link = document.createElement("a");
    link.href = url;
    link.download = "seer-recovery-codes.txt";
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  const body = (
    <>
      <ol
        aria-label="一次性恢复码"
        className="grid grid-cols-2 gap-x-3 gap-y-2 rounded-xl border bg-surface p-4 font-mono text-[13px] select-all"
      >
        {codes.map((code) => (
          <li key={code} className="wrap-anywhere even:text-right">
            <code>{code}</code>
          </li>
        ))}
      </ol>
      <div className="grid grid-cols-2 gap-3">
        <Button className="px-2" variant="outline" onClick={copy}>
          {recovery ? <Copy aria-hidden="true" /> : <Icon name="copy" />}
          复制全部
        </Button>
        <Button className="px-2" variant="outline" onClick={download}>
          <Download aria-hidden="true" />
          下载文件
        </Button>
      </div>
      {notice && (
        <p role="status" className="text-sm">
          {notice}
        </p>
      )}
      <FieldLabel htmlFor="codes-saved" className="flex items-center gap-2.5 py-1">
        <Checkbox
          id="codes-saved"
          checked={saved}
          onCheckedChange={(value) => setSaved(value === true)}
        />
        我已妥善保存这些恢复码
      </FieldLabel>
      <Button
        disabled={!saved}
        className="submit-action"
        size="lg"
        onClick={() => window.location.replace(updated ? "/account/security" : "/sign-in")}
      >
        {updated ? "我已保存，返回登录与安全" : "我已保存，重新登录"}
      </Button>
    </>
  );
  if (!recovery)
    return (
      <Task title="保存恢复码" description={message}>
        {body}
      </Task>
    );
  return (
    <>
      <header className="auth-heading">
        <h1 className="text-xl font-medium">保存新的恢复码</h1>
        <p className="text-sm leading-6 text-muted-foreground">{message}</p>
      </header>
      {body}
    </>
  );
}

export function FactorSettings({ mode, profile, back, onCodes, returnTo }: Props) {
  const mfa = !!profile?.mfa;
  const approval = usePersonalProof(profile);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [code, setCode] = useState("");
  const [setup, setSetup] = useState<Enrollment>();
  const [codes, setCodes] = useState<string[]>();
  const [expired, setExpired] = useState(false);
  const recovery = mode === "recover";
  const [resume, setResume] = useState(false);
  const [preview, setPreview] = useState<string>();
  const [saved, setSaved] = useState(false);
  const [copied, setCopied] = useState("");
  async function copyContinuation() {
    if (!preview) return;
    try {
      await navigator.clipboard.writeText(preview);
      setCopied("已复制续接码，请单独保存并清除剪贴板。");
    } catch {
      setCopied("无法使用剪贴板，请选中上方续接码手动复制。");
    }
  }
  const left = useRef(false);
  const formRef = useRef<HTMLFormElement>(null);

  useEffect(() => {
    function clear() {
      formRef.current?.reset();
      setPreview(undefined);
      setCodes(undefined);
      onCodes?.(false);
      setCode("");
      setSetup(undefined);
      setExpired(true);
    }
    function leave() {
      left.current = true;
      setBusy(false);
      clear();
    }
    const until = setup?.expiresAt ?? (codes || preview ? Date.now() + 300_000 : undefined);
    const timer = until ? window.setTimeout(clear, Math.max(0, until - Date.now())) : undefined;
    window.addEventListener("pagehide", leave);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("pagehide", leave);
    };
  }, [setup, codes, preview, onCodes]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || left.current || (preview && !saved)) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (setup) data.id = setup.id;
    if (preview) data.continuationCode = preview;
    setIssue("");
    const action = setup ? "factor/confirm" : resume ? "factor/resume" : actions[mode];
    if (!setup && !recovery && mfa) {
      approval.confirm({
        path: `identity/${action}`,
        body: data,
        summary: `${title}。${description}`,
        accept: `验证并${label}`,
        perform: (body) => perform(form, action, body),
      });
      return;
    }
    await perform(form, action, data);
  }
  async function perform(form: HTMLFormElement, action: string, data: object) {
    setBusy(true);
    const res = await postIdentity(action, data);
    if (left.current) return;
    setBusy(false);
    if (res.status === 202 && res.data.continuationCode) {
      // Keep the original inputs in the form only until explicit consent.
      setSaved(false);
      setCopied("");
      setPreview(res.data.continuationCode);
      return;
    }
    form.reset();
    setCode("");
    setPreview(undefined);
    if (!res.ok) {
      if (!setup && !recovery && mfa && res.status === 403)
        throw new VerificationIssue(problem(res.status));
      if (!setup && !recovery && (!res.status || res.status >= 500)) {
        setExpired(true);
      } else if (setup && res.status === 400) {
        setSetup(undefined);
        setExpired(true);
      } else if (setup && res.status === 403)
        setIssue("验证未通过。请用新验证器当前显示的 6 位数字重试。");
      else if (recovery && res.status === 401)
        setIssue("验证未通过，请核对账户、密码和你输入的恢复码或续接码。");
      else if (preview && !res.status)
        setIssue(
          "无法确认恢复是否已开始。请先选择「使用续接码」。若恢复尚未开始，可用原恢复码重试。",
        );
      else setIssue(problem(res.status));
    } else if (res.data.totpURI) {
      const key = new URL(res.data.totpURI).searchParams.get("secret");
      if (key) {
        if (preview) setResume(true);
        setExpired(false);
        setSetup({ id: res.data.id, key, qr: res.data.qr, expiresAt: res.data.expiresAt });
      } else setIssue("无法开始设置，请重新设置验证器。");
    } else if (Array.isArray(res.data.backupCodes)) {
      // The server may have committed before the local timer fired.
      setExpired(false);
      setSetup(undefined);
      onCodes?.(true);
      setCodes(res.data.backupCodes);
    } else window.location.replace("/sign-in");
  }
  async function cancel() {
    if (busy || left.current) return;
    if (setup) {
      setBusy(true);
      const res = await postIdentity("factor/cancel", { id: setup.id });
      if (left.current) return;
      setBusy(false);
      if (!res.ok) {
        if (res.status === 400 || res.status === 403) {
          setSetup(undefined);
          setExpired(true);
        } else setIssue("无法确认设置是否已取消，请稍后重试。");
        return;
      }
    }
    if (back) back();
    else window.location.replace(!setup && returnTo ? returnTo : "/sign-in");
  }
  if (codes) return <BackupCodes codes={codes} updated={mode === "codes"} recovery={recovery} />;
  if (expired && !recovery)
    return (
      <Task
        title="验证已结束"
        busy={busy}
        description={
          busy ? "正在等待确认结果…" : "为保护账户安全，敏感信息已隐藏。请重新登录或重新发起设置。"
        }
      >
        {!busy && (
          <Button onClick={() => location.replace("/account/security")}>返回登录与安全</Button>
        )}
      </Task>
    );
  if (expired)
    return (
      <>
        <p role="status" className="text-sm text-center">
          {busy
            ? "正在等待确认结果…"
            : "为保护账户安全，恢复信息已隐藏。请重新发起恢复或返回登录。"}
        </p>
        {!busy && recovery && (
          <Button
            variant="link"
            className="secondary-link"
            onClick={() => window.location.reload()}
          >
            重新发起恢复
          </Button>
        )}
        {!busy && <ReturnLink />}
      </>
    );
  const title = setup
    ? mfa || recovery
      ? "确认新验证器"
      : "开启双重验证"
    : preview
      ? "保存续接码"
      : resume
        ? "继续恢复验证器"
        : mfa && mode === "factor"
          ? "更换验证器"
          : titles[mode];
  const description = setup
    ? "用验证器扫描二维码或手动输入设置密钥，并在 5 分钟内完成验证。"
    : preview
      ? "继续将用掉最后一枚恢复码。请在 5 分钟内单独保存续接码，设置中断时可用它和当前密码继续。"
      : resume
        ? "仅当恢复码已用完且新验证器尚未启用时，才能用续接码继续。"
        : instructions[mode];
  const label = setup
    ? "验证并启用"
    : preview
      ? "我已保存，继续设置"
      : resume
        ? "继续恢复"
        : submitLabels[mode];
  const body = (
    <>
      <form
        ref={formRef}
        key={setup ? "confirm" : resume ? "resume" : mode}
        method="post"
        className="identity-form flex flex-col gap-5"
        onSubmit={submit}
      >
        {setup ? (
          <>
            <Image
              alt="设置验证器的二维码"
              src={setup.qr}
              width={176}
              height={176}
              unoptimized
              className="self-center rounded-xl border bg-white p-2"
            />
            <Button
              type="button"
              variant="outline"
              disabled={busy}
              onClick={async () => {
                try {
                  await navigator.clipboard.writeText(setup.key);
                  setCopied("设置密钥已复制，请妥善保管。");
                } catch {
                  setCopied("无法访问剪贴板，请展开下方设置密钥手动复制。");
                }
              }}
            >
              {mode === "recover" ? <Copy aria-hidden="true" /> : <Icon name="copy-key" />}
              复制设置密钥
            </Button>
            {copied && <p role="status">{copied}</p>}
            <details className="text-center text-sm">
              <summary className="cursor-pointer text-primary">手动输入设置密钥</summary>
              <code className="mt-2 block wrap-anywhere rounded-xl bg-muted p-3 select-all">
                {setup.key}
              </code>
            </details>
            <Field>
              <FieldLabel className="sr-only" htmlFor="new-code">
                新验证器的 6 位验证码
              </FieldLabel>
              <InputOTP
                id="new-code"
                name="code"
                value={code}
                onChange={setCode}
                maxLength={6}
                pattern="[0-9]*"
                inputMode="numeric"
                required
                autoComplete="one-time-code"
                containerClassName="w-full justify-center"
              >
                <InputOTPGroup className="w-full max-w-[376px] gap-2 sm:gap-3">
                  {[0, 1, 2, 3, 4, 5].map((index) => (
                    <InputOTPSlot
                      index={index}
                      key={index}
                      className="h-13 min-w-0 flex-1 rounded-xl border bg-background text-lg first:rounded-l-xl last:rounded-r-xl"
                    />
                  ))}
                </InputOTPGroup>
              </InputOTP>
            </Field>
            {recovery && (
              <p className="text-sm text-muted-foreground">
                {resume
                  ? "取消不会恢复旧验证器。若设置中断，可用已保存的续接码继续。"
                  : "这枚恢复码已用过。取消不会恢复旧验证器，下次需用另一枚恢复码重新开始。"}
              </p>
            )}
          </>
        ) : (
          <div className={preview ? "hidden" : "contents"}>
            {recovery && (
              <Field>
                <FieldLabel htmlFor="account">账户</FieldLabel>
                <Input
                  required
                  maxLength={254}
                  name="identifier"
                  id="account"
                  autoComplete="username"
                  placeholder="邮箱或用户名"
                  autoCapitalize="none"
                  spellCheck={false}
                />
              </Field>
            )}
            {(!mfa || recovery) && (
              <AuthField
                type="password"
                id="proof-pw"
                name="password"
                placeholder="请输入当前密码"
                label="当前密码"
                autoComplete="current-password"
                maxLength={128}
                required
              />
            )}
            {recovery && (
              <Field>
                <FieldLabel htmlFor={resume ? "continuation-code" : "backup-code"}>
                  {resume ? "续接码" : "一次性恢复码"}
                </FieldLabel>
                <Input
                  id={resume ? "continuation-code" : "backup-code"}
                  name={resume ? "continuationCode" : "backupCode"}
                  type="password"
                  required
                  maxLength={128}
                  autoComplete="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  placeholder={resume ? "输入保存的续接码" : "输入已保存的恢复码"}
                />
              </Field>
            )}
          </div>
        )}
        {preview && (
          <>
            <code
              id="continuation"
              className="block rounded-2xl bg-muted p-4 font-mono text-sm leading-6 wrap-anywhere select-all"
            >
              {preview}
            </code>
            <Button type="button" variant="outline" disabled={busy} onClick={copyContinuation}>
              <Copy aria-hidden="true" />
              复制续接码
            </Button>
            {copied && (
              <p role="status" className="text-sm">
                {copied}
              </p>
            )}
            <FieldLabel htmlFor="continuation-saved" className="flex items-center gap-2.5 py-1">
              <Checkbox
                id="continuation-saved"
                checked={saved}
                disabled={busy}
                onCheckedChange={(value) => setSaved(value === true)}
              />
              我已单独保存续接码
            </FieldLabel>
          </>
        )}
        <Issue message={issue} />
        {recovery ? (
          <Submit
            busy={busy}
            label={label}
            disabled={(!!preview && !saved) || (!!setup && code.length !== 6)}
          />
        ) : (
          <TaskActions
            busy={busy}
            cancel={() => void cancel()}
            label={label}
            disabled={!!setup && code.length !== 6}
          />
        )}
      </form>
      {recovery && !setup && !preview && (
        <>
          {!resume && (
            <details className="text-sm leading-6 text-muted-foreground">
              <summary className="cursor-pointer text-primary">找不到恢复码？</summary>
              <p className="pt-2">
                如果还能使用原验证器，请返回验证。若验证器和恢复码都已丢失，请联系管理员核实账户归属。请勿向任何人发送密码或验证码。
              </p>
            </details>
          )}
          <Button
            variant="link"
            className="secondary-link"
            disabled={busy}
            onClick={() => {
              setIssue("");
              setResume(!resume);
            }}
          >
            {resume ? "使用一次性恢复码" : "使用续接码"}
          </Button>
        </>
      )}
      {recovery && (
        <Button
          variant="link"
          className="secondary-link"
          disabled={busy}
          onClick={() => void cancel()}
        >
          {setup ? "取消设置" : returnTo ? "返回双重验证" : "返回登录"}
        </Button>
      )}
    </>
  );
  if (!recovery)
    return (
      <PersonalTask
        approval={approval}
        title={title}
        description={description}
        busy={busy}
        close={() => void cancel()}
      >
        {body}
      </PersonalTask>
    );
  return (
    <>
      <header className="auth-heading">
        <h1 className="text-xl font-medium">{title}</h1>
        <p className="text-sm leading-6 text-muted-foreground">{description}</p>
      </header>
      {body}
    </>
  );
}
