"use client";

import { CircleHelp, Fingerprint } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AuthField } from "./auth-fields";
import { Issue, postIdentity, problem } from "./identity-ui";
import { credentialPrompt } from "./login-methods";
import { PersonalTask, usePersonalProof } from "./personal-proof";
import { Added, BindEmail } from "./portal/bind-email";
import { Detail, GithubMark, Task, TaskActions, Tile } from "./portal/common";
import type { Profile } from "./portal/sections";
import { Button } from "./ui/button";
import { Field, FieldLabel } from "./ui/field";
import { Input } from "./ui/input";
import { Spinner } from "./ui/spinner";
import { type BrowserPrompt, VerificationIssue } from "./verification";

export type PublicKeyInfo = { id: string; name: string; created?: string };
type Props = {
  provider: "github" | "passkey" | "email" | "password";
  profile: Profile;
  keys: PublicKeyInfo[];
  addKey: boolean;
  back: () => void;
};

function VerifyGithub({ available, close }: { available: boolean; close: () => void }) {
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  async function verify() {
    if (busy) return;
    setBusy(true);
    const result = await postIdentity("github/start", {});
    if (result.ok && result.data.location) window.location.assign(result.data.location);
    else {
      setIssue(problem(result.status));
      setBusy(false);
    }
  }
  return (
    <Task
      title="重新确认身份"
      close={close}
      busy={busy}
      description={
        available
          ? "请用已关联的 GitHub 账户重新登录，并在 5 分钟内回到「登录与安全」完成操作。"
          : "GitHub 登录暂时不可用，请稍后重试或联系管理员。"
      }
    >
      <Issue message={issue} />
      {available && (
        <Button onClick={verify} disabled={busy}>
          {busy ? <Spinner /> : <GithubMark />}使用 GitHub 重新登录
        </Button>
      )}
    </Task>
  );
}

function KeyFields() {
  return (
    <>
      <div className="flex items-center gap-3">
        <Tile>
          <Fingerprint />
        </Tile>
        <Detail title="在当前设备上创建" detail="请使用你信任的个人设备。" />
      </div>
      <Field>
        <FieldLabel htmlFor="key-name">密钥名称</FieldLabel>
        <Input
          id="key-name"
          name="name"
          required
          maxLength={40}
          autoComplete="off"
          defaultValue="通行密钥"
          placeholder="例如，个人电脑"
        />
      </Field>
      <details className="ac-key-help">
        <summary className="ac-link">
          <CircleHelp aria-hidden="true" />
          无法使用通行密钥？
        </summary>
        <p>请先设置屏幕锁，再用支持通行密钥的浏览器添加。也可以换一台你信任的设备。</p>
      </details>
    </>
  );
}

export function Credentials({ provider, profile, keys, addKey, back }: Props) {
  const approval = usePersonalProof(profile);
  const [selection, select] = useState<PublicKeyInfo>();
  const [manage, setManage] = useState(provider === "passkey" && !!keys.length && !addKey);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [added, setAdded] = useState(false);
  const [sent, setSent] = useState(false);
  const [check, setCheck] = useState(false);
  const [unknown, setUnknown] = useState(false);
  const passwordless = !profile.password;
  const remove = (provider === "github" && profile.github) || !!selection;
  const title = {
    email: profile.email ? "更换邮箱" : "添加联系邮箱",
    password: passwordless ? "设置登录密码" : "修改密码",
    github: profile.github ? "解除 GitHub 关联" : "关联 GitHub",
    passkey: selection ? "移除通行密钥" : "添加通行密钥",
  }[provider];
  const description = {
    email: profile.changing
      ? "请核对新邮箱地址。重新申请后，之前的确认链接会失效。"
      : profile.email
        ? "提交后，其他设备会退出登录，已有应用授权会失效。确认新邮箱前，原邮箱仍有效，新的应用授权会暂停。"
        : "用于接收安全提醒。请使用你能收取确认邮件的地址。",
    password: passwordless
      ? `设置后，所有设备需重新登录，应用需重新授权。可用 ${profile.username ?? "邮箱"} 和密码登录，也可沿用原来的登录方式。`
      : "修改密码后，所有设备需重新登录，应用需重新授权。",
    github: profile.github
      ? "解除后不能再通过 GitHub 登录，仍可使用密码登录。"
      : "授权后可能需要邮件确认。关联成功后，可用该 GitHub 账户登录。",
    passkey: selection
      ? `移除后，将无法使用“${selection.name}”登录。`
      : "按设备提示使用面容、指纹或锁屏密码。SEER 不会读取这些信息。",
  }[provider];
  const label = {
    email: "发送确认邮件",
    password: passwordless ? "保存密码" : "保存新密码",
    github: profile.github ? "解除关联" : "前往 GitHub 授权",
    passkey: selection ? "确认移除" : "继续",
  }[provider];

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || check || unknown) return;
    const form = event.currentTarget;
    const data = Object.fromEntries(new FormData(form));
    if (provider === "password") {
      if (data.newPassword !== data.confirmation) {
        setIssue("两次输入的密码不一致，请重新输入。");
        form.querySelector<HTMLInputElement>("#confirm-password")?.focus();
        return;
      }
      delete data.confirmation;
    }
    if (provider === "passkey" && !selection && !String(data.name).trim()) {
      setIssue("请输入密钥名称。");
      return;
    }
    const action = {
      github: profile.github ? "github/unlink" : "github/start",
      passkey: selection ? "passkey/remove" : "passkey/register-options",
      password: "change-password",
      email: "change-email",
    }[provider];
    setIssue("");
    approval.confirm({
      path: `identity/${action}`,
      body: {
        ...data,
        ...(action === "github/start" && { link: true }),
        ...(selection && { id: selection.id }),
      },
      summary: `${title}。${description}`,
      accept: `验证并${label.replace(/^确认/, "")}`,
      perform: (body, prompt) => perform(action, body, prompt),
    });
  }

  async function perform(action: string, data: object, prompt: BrowserPrompt) {
    setBusy(true);
    try {
      if (provider === "passkey" && !selection) {
        const message = await credentialPrompt("register", data, prompt);
        if (message) {
          if (!passwordless || profile.mfa) throw new VerificationIssue(message);
          setIssue(message);
        } else setAdded(true);
        return;
      }
      const result = await postIdentity(action, data);
      if (!result.ok) {
        if (passwordless && result.status === 403) setCheck(true);
        else if ((!passwordless || profile.mfa) && (result.status === 403 || result.status === 401))
          throw new VerificationIssue(problem(result.status));
        else {
          setIssue(problem(result.status));
          setUnknown(!result.status || result.status >= 500);
        }
      } else if (provider === "email") setSent(true);
      else if (provider === "password") window.location.replace("/sign-in");
      else if (remove) window.location.replace("/account/security");
      else if (result.data.location) window.location.assign(result.data.location);
      else {
        setUnknown(true);
        setIssue(problem(0));
      }
    } catch (error) {
      if (error instanceof VerificationIssue) throw error;
      setIssue(problem(0));
      setUnknown(true);
    } finally {
      setBusy(false);
    }
  }

  if (added) return <Added />;
  if (sent)
    return (
      <Task
        title="请查看新邮箱"
        description="如果地址可用，请在 15 分钟内打开邮件中的链接确认。确认前暂停新的应用授权，确认后请重新登录。"
        close={() => location.replace("/account/security")}
      >
        <Button onClick={() => location.replace("/account/security")}>返回登录与安全</Button>
      </Task>
    );
  if (manage)
    return (
      <Task
        title="通行密钥"
        description="查看已添加的通行密钥，或在另一台设备上添加备用密钥。"
        close={back}
      >
        <ul className="ac-keys">
          {keys.map((key) => (
            <li key={key.id}>
              <Tile>
                <Fingerprint />
              </Tile>
              <Detail title={<bdi>{key.name}</bdi>} detail={key.created} />
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  select(key);
                  setManage(false);
                }}
              >
                移除
              </Button>
            </li>
          ))}
        </ul>
        {keys.length < 10 ? (
          <Button onClick={() => setManage(false)}>添加通行密钥</Button>
        ) : (
          <p>已有 10 枚通行密钥，移除一枚后才可继续添加。</p>
        )}
      </Task>
    );
  if (selection && (!profile.password || !profile.confirmed))
    return (
      <Task
        title="暂时无法移除通行密钥"
        description="为避免无法登录，请先验证联系邮箱并设置密码。"
        close={back}
      >
        <Button
          nativeButton={false}
          render={
            <a href={profile.confirmed ? "/account/security?edit=password" : "/account/profile"} />
          }
        >
          {profile.confirmed ? "设置密码" : "查看联系邮箱"}
        </Button>
      </Task>
    );
  if (provider === "passkey" && !selection && keys.length >= 10)
    return (
      <Task
        title="通行密钥已达上限"
        close={back}
        description="每个账户最多可添加 10 枚。请先移除一枚。"
      >
        <Button onClick={() => setManage(true)}>管理通行密钥</Button>
      </Task>
    );
  if (passwordless && ((!profile.recentGithub && !profile.recentEmail) || check)) {
    if (!profile.github && profile.confirmed)
      return (
        <Task
          title="重新确认身份"
          description="请用邮箱验证码重新登录，并在 5 分钟内回到「登录与安全」完成操作。"
          close={back}
        >
          <Button nativeButton={false} render={<a href="/sign-in" />}>
            重新登录
          </Button>
        </Task>
      );
    return <VerifyGithub available={profile.githubAvailable && profile.github} close={back} />;
  }
  if (provider === "email" && !profile.confirmed && !profile.changing)
    return <BindEmail profile={profile} close={back} reverify={() => setCheck(true)} />;
  return (
    <PersonalTask
      approval={approval}
      icon={provider === "passkey" && !selection ? "fingerprint-dialog" : undefined}
      title={title}
      description={description}
      close={back}
      busy={busy}
    >
      <form method="post" onSubmit={submit}>
        {provider === "email" && (
          <AuthField
            id="next-email"
            name="email"
            type="email"
            autoComplete="email"
            required
            maxLength={254}
            label={profile.email ? "新邮箱地址" : "邮箱地址"}
            hint="确认后才会成为你的联系邮箱。"
            placeholder="输入邮箱地址"
          />
        )}
        {provider === "passkey" && !selection && <KeyFields />}
        {provider === "password" && (
          <>
            <AuthField
              id="new-password"
              name="newPassword"
              type="password"
              label="新密码"
              required
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              placeholder="输入 12–128 个字符"
              hint="请使用没有在其他地方用过的长密码。"
            />
            <AuthField
              id="confirm-password"
              name="confirmation"
              type="password"
              label="确认新密码"
              required
              autoComplete="new-password"
              minLength={12}
              maxLength={128}
              placeholder="再次输入新密码"
            />
          </>
        )}
        {(provider === "passkey" || provider === "github") && (
          <p>更改后，其他设备需重新登录，应用需重新授权。</p>
        )}
        <Issue message={issue} />
        {passwordless && provider === "passkey" && issue && (
          <Button type="button" variant="link" onClick={() => setCheck(true)}>
            重新验证身份
          </Button>
        )}
        {unknown ? (
          <Button
            type="button"
            variant="outline"
            onClick={() => location.replace("/account/security")}
          >
            刷新安全设置
          </Button>
        ) : (
          <TaskActions cancel={back} busy={busy} label={label} destructive={remove} />
        )}
      </form>
    </PersonalTask>
  );
}
