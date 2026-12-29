"use client";

import { type FormEvent, useState } from "react";
import { AuthField } from "../auth-fields";
import { AuthCode } from "../auth-otp";
import { Issue } from "../identity-ui";
import { PersonalTask, usePersonalProof } from "../personal-proof";
import { Button } from "../ui/button";
import { DialogFooter } from "../ui/dialog";
import { VerificationIssue } from "../verification";
import { ApiIssue, api, explain } from "../workspace";
import { Task, TaskActions } from "./common";
import type { Profile } from "./sections";

export function Added() {
  const done = () => location.replace("/account/security");
  return (
    <Task
      icon="success-dialog"
      title="已添加登录方式"
      description="下次登录时可直接选择。"
      close={done}
    >
      <Button onClick={done}>完成</Button>
    </Task>
  );
}

export function BindEmail({
  profile,
  close,
  reverify,
}: {
  profile: Profile;
  close: () => void;
  reverify: () => void;
}) {
  const approval = usePersonalProof(profile);
  const [email, setEmail] = useState("");
  const [ticket, setTicket] = useState("");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [done, setDone] = useState(false);
  const [issue, setIssue] = useState("");
  const [unknown, setUnknown] = useState(false);
  const [sent, setSent] = useState(false);
  async function request(body: object) {
    if (busy || unknown) return;
    setBusy(true);
    setIssue("");
    setSent(false);
    try {
      const result = await api<{ ticket?: string; ok?: boolean }>("me/profile", {
        method: "POST",
        body,
        version: profile.context,
      });
      if (result.ok) setDone(true);
      else if (result.ticket) {
        setSent(!!ticket);
        setTicket(result.ticket);
      }
    } catch (error) {
      if (error instanceof ApiIssue) {
        if (!ticket && error.status === 403 && !profile.password) {
          reverify();
          return;
        }
        if (!ticket && error.status === 403 && profile.password)
          throw new VerificationIssue("无法确认身份，请检查密码和验证方式。");
        if (error.detail.code === "expired_code") {
          setTicket("");
          setIssue("验证码已失效或邮箱不可用。请核对邮箱，重新申请验证码。");
          return;
        }
        if (error.detail.code === "invalid_code") {
          setIssue("验证码不正确，请输入最新邮件中的验证码。");
          return;
        }
        setUnknown(!error.status || error.status >= 500 || error.status === 412);
      }
      setIssue(explain(error));
    } finally {
      setBusy(false);
      setCode("");
    }
  }
  function begin(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    setEmail(String(data.email).trim().toLowerCase());
    setIssue("");
    approval.confirm({
      path: "me/profile",
      body: { action: "bind-email", ...data },
      version: profile.context,
      summary: `验证身份后，如果邮箱可用，我们会向 ${String(data.email).trim()} 发送验证码。验证邮箱后才会完成绑定。`,
      accept: "验证并发送",
      perform: request,
    });
  }
  if (done) return <Added />;
  const refresh = (
    <Button type="button" onClick={() => location.replace("/account/security")}>
      刷新安全设置
    </Button>
  );
  if (ticket)
    return (
      <Task
        title="验证邮箱"
        description={`请输入 ${email[0]}•••@${email.split("@")[1]} 收到的验证码。请在首次发送后 5 分钟内完成验证。`}
        busy={busy}
        close={close}
      >
        <form
          method="post"
          onSubmit={(e) => {
            e.preventDefault();
            void request({ action: "confirm-email", ticket, code });
          }}
        >
          <AuthCode value={code} onChange={setCode} disabled={busy || unknown} label="邮箱验证码" />
          <Issue message={issue} />
          {sent && <p role="status">已重新申请验证码。请使用最新邮件中的验证码，有效期不延长。</p>}
          {unknown ? (
            refresh
          ) : (
            <>
              <DialogFooter>
                <Button
                  type="button"
                  variant="outline"
                  disabled={busy}
                  onClick={() => {
                    setTicket("");
                    setCode("");
                    setIssue("");
                  }}
                >
                  改用其他邮箱
                </Button>
                <Button type="submit" disabled={busy || code.length !== 6}>
                  验证并绑定
                </Button>
              </DialogFooter>
              <Button
                type="button"
                variant="link"
                disabled={busy}
                onClick={() => request({ action: "resend", ticket, email })}
              >
                重新发送
              </Button>
            </>
          )}
        </form>
      </Task>
    );
  return (
    <PersonalTask
      approval={approval}
      title="添加登录邮箱"
      description="请填写能接收验证码的邮箱。绑定后，本机保持登录，其他设备需重新登录，应用需重新授权。"
      close={close}
      busy={busy}
    >
      <form method="post" onSubmit={begin}>
        <AuthField
          type="email"
          name="email"
          id="bind-email"
          label="邮箱"
          required
          maxLength={254}
          autoComplete="email"
          placeholder="输入邮箱地址"
        />
        <Issue message={issue} />
        {unknown ? refresh : <TaskActions busy={busy} cancel={close} label="发送验证码" />}
      </form>
    </PersonalTask>
  );
}
