"use client";

import {
  ArrowRight,
  Fingerprint,
  History,
  KeyRound,
  LockKeyhole,
  Mail,
  MonitorSmartphone,
  ShieldCheck,
  Smartphone,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Credentials, type PublicKeyInfo } from "./credentials";
import { FactorSettings } from "./factor-settings";
import { Issue, postIdentity, problem } from "./identity-ui";
import {
  Detail,
  GithubMark,
  Note,
  PageHeader,
  Panel,
  Row,
  StatusBadge,
  Task,
  TaskActions,
  Tile,
  type Tone,
} from "./portal/common";
import type { Profile } from "./portal/sections";
import { Button } from "./ui/button";
import { Notice } from "./workspace";

type PanelId = "github" | "passkey" | "password" | "email" | "factor" | "codes";
function initialPanel(edit: string | undefined, profile: Profile) {
  if (edit === "password" || edit === "factor" || edit === "passkey") return edit;
  if (edit === "email" && (profile.mail || profile.changing)) return edit;
  if (edit === "github" && (profile.github || profile.githubAvailable)) return edit;
  if (edit === "codes" && profile.mfa) return edit;
}

function PendingEmail({ close, profile }: { close: () => void; profile: Profile }) {
  const [retry, setRetry] = useState(false);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  const [confirm, setConfirm] = useState(false);
  async function cancel() {
    if (busy) return;
    setBusy(true);
    setIssue("");
    const result = await postIdentity("cancel-change", {});
    if (result.ok) location.replace("/account/security");
    else {
      setIssue(
        result.status === 403
          ? "请在发起更改的设备上取消，或刷新页面检查当前状态。"
          : problem(result.status),
      );
      setBusy(false);
    }
  }
  if (retry)
    return <Credentials provider="email" profile={profile} keys={[]} addKey={false} back={close} />;
  return (
    <Task
      title={confirm ? "取消邮箱变更？" : "请先确认新邮箱"}
      close={close}
      busy={busy}
      description={
        confirm
          ? "确认邮件中的链接将失效。原有邮箱设置不会改变。"
          : "请查看新邮箱。确认前会暂停新的应用授权和安全设置，确认后请重新登录。"
      }
    >
      <Issue message={issue} />
      {issue ? (
        <Button variant="outline" onClick={() => location.reload()}>
          重新检查
        </Button>
      ) : confirm ? (
        <form
          method="post"
          onSubmit={(event) => {
            event.preventDefault();
            void cancel();
          }}
        >
          <TaskActions
            cancel={() => setConfirm(false)}
            busy={busy}
            label="确认取消变更"
            destructive
          />
        </form>
      ) : (
        <div className="flex flex-wrap justify-end gap-3">
          {profile.password && profile.mail && (
            <Button variant="link" onClick={() => setRetry(true)}>
              重新填写邮箱
            </Button>
          )}
          <Button variant="outline" onClick={() => setConfirm(true)}>
            取消邮箱变更
          </Button>
          <Button onClick={() => location.reload()}>重新检查</Button>
        </div>
      )}
    </Task>
  );
}

function Setting({
  icon,
  title,
  detail,
  mobileDetail,
  action,
  open,
  tone,
  badge,
  className,
}: {
  icon: ReactNode;
  title: string;
  detail: string;
  mobileDetail?: string;
  action: string;
  open: () => void;
  tone?: Tone;
  badge?: ReactNode;
  className?: string;
}) {
  return (
    <div className={className}>
      <div className="ac-setting ac-desktop">
        {icon}
        <Detail title={title} detail={detail} />
        <Button size="sm" variant="outline" aria-label={`${title}，${action}`} onClick={open}>
          {action}
        </Button>
      </div>
      <div className="ac-mobile">
        <Row
          icon={icon}
          tone={tone}
          title={title}
          detail={mobileDetail ?? detail}
          trailing={badge}
          onClick={open}
        />
      </div>
    </div>
  );
}

export function Security({
  profile,
  keys,
  devices,
  edit,
  onCodes,
}: {
  profile: Profile;
  keys: PublicKeyInfo[];
  devices: number;
  edit?: string;
  onCodes: (saving: boolean) => void;
}) {
  const [panel, setPanel] = useState<PanelId | undefined>(() => initialPanel(edit, profile));
  const [addKey, setAddKey] = useState(edit === "passkey");
  function close() {
    setPanel(undefined);
    setAddKey(false);
    if (new URL(location.href).searchParams.has("edit"))
      history.replaceState(history.state, "", "/account/security");
  }
  const needsAnchor =
    panel === "factor" || panel === "codes" || (panel === "github" && profile.github);
  function dialog() {
    if (!panel) return null;
    if (profile.changing) return <PendingEmail close={close} profile={profile} />;
    if (
      (needsAnchor && (!profile.confirmed || !profile.password)) ||
      (panel === "email" && profile.confirmed && !profile.password)
    ) {
      const needMail = !profile.confirmed;
      return (
        <Task
          title={needMail ? "请先确认联系邮箱" : "请先设置登录密码"}
          description={
            needMail
              ? "为避免失去账户访问权限，此操作需要已确认的邮箱和登录密码。"
              : "此操作需要使用密码确认身份。设置密码后，你仍可以通过 GitHub 登录。"
          }
          close={close}
        >
          {needMail && !profile.mail ? (
            <p>当前未启用邮件服务，请联系管理员。</p>
          ) : (
            <Button onClick={() => setPanel(needMail ? "email" : "password")}>
              {needMail ? "添加联系邮箱" : "设置密码"}
            </Button>
          )}
        </Task>
      );
    }
    if (panel === "factor" || panel === "codes") {
      return <FactorSettings mode={panel} mfa={profile.mfa} back={close} onCodes={onCodes} />;
    }
    return (
      <Credentials provider={panel} profile={profile} keys={keys} addKey={addKey} back={close} />
    );
  }
  return (
    <>
      <PageHeader
        title="登录与安全"
        description="你可以保留多种登录方式。更改安全设置时，还需再确认一次身份。"
      />
      {profile.changing && (
        <div className="flex flex-wrap items-center gap-3">
          <Notice message="新邮箱待确认，当前已暂停应用授权。请检查新邮箱。" />
          <Button variant="outline" onClick={() => setPanel("email")}>
            查看邮箱变更
          </Button>
        </div>
      )}
      <div className="ac-columns">
        <div className="ac-stack ac-settings">
          <h2 className="ac-mobile">登录方式</h2>
          <Panel title="登录方式">
            <div className="ac-setting-list">
              {(profile.githubAvailable || profile.github) && (
                <Setting
                  title="GitHub"
                  icon={<GithubMark />}
                  tone="neutral"
                  detail={profile.github ? "已关联，可使用 GitHub 登录" : "未绑定"}
                  action={profile.github ? "管理" : "绑定"}
                  open={() => setPanel("github")}
                />
              )}
              <Setting
                title="通行密钥"
                icon={<Fingerprint />}
                className="ac-passkey-row"
                detail={
                  keys.length
                    ? `${keys.length} 枚 · ${keys[0]?.name}`
                    : "未添加，可用指纹、面容或锁屏密码登录"
                }
                mobileDetail={keys.length ? "用指纹、面容或锁屏密码登录" : "未添加"}
                action={keys.length ? "管理" : "添加"}
                open={() => setPanel("passkey")}
              />
              <Setting
                title="登录密码"
                icon={<LockKeyhole />}
                tone={profile.password ? "info" : "warning"}
                detail={profile.password ? "已设置，可使用密码登录" : "尚未设置，可继续使用 GitHub"}
                action={profile.password ? "修改密码" : "设置密码"}
                open={() => setPanel("password")}
              />
            </div>
          </Panel>
          <h2 className="ac-mobile">双重验证</h2>
          <Panel title="双重验证">
            <div className="ac-setting-list">
              <Setting
                title="验证器应用"
                icon={<Smartphone />}
                tone={profile.mfa ? "success" : "info"}
                detail={
                  profile.mfa
                    ? "已开启 · 登录时使用每 30 秒更新的动态码"
                    : "使用 6 位动态码保护账户"
                }
                mobileDetail="使用 6 位动态码"
                badge={profile.mfa && <StatusBadge>已开启</StatusBadge>}
                action={profile.mfa ? "更换" : "开启"}
                open={() => setPanel("factor")}
              />
              {profile.mfa && (
                <Setting
                  title="恢复码"
                  icon={<KeyRound />}
                  tone="neutral"
                  detail="遗失验证器时使用，仅在生成时展示一次"
                  mobileDetail="遗失验证器时使用"
                  action="重新生成"
                  open={() => setPanel("codes")}
                />
              )}
            </div>
          </Panel>
          {profile.mail && !profile.email && !profile.changing && (
            <Panel className="ac-contact-setting">
              <Setting
                title="联系邮箱"
                icon={<Mail />}
                detail="未添加，确认后可接收安全提醒"
                action="添加邮箱"
                open={() => setPanel("email")}
              />
            </Panel>
          )}
          <Note icon={ShieldCheck} className="ac-mobile">
            更改安全设置前会要求验证身份。解除最后一种可用的登录方式前，请先添加一种新的方式。
          </Note>
          <a className="ac-link ac-mobile ac-centered" href="/account/activity">
            <History aria-hidden="true" />
            查看账户活动
          </a>
        </div>
        <aside className="ac-stack ac-desktop">
          <Panel className="ac-summary">
            <Tile tone={profile.mfa ? "success" : "warning"}>
              <ShieldCheck />
            </Tile>
            <h2>{profile.mfa ? "已开启双重验证" : "保护你的账户"}</h2>
            <p>
              {profile.mfa
                ? "如果要换手机，请先确认新验证器可以使用，再移除原设备的凭据。"
                : "开启双重验证后，即使密码泄露，登录时也需要验证器中的动态码。"}
            </p>
            <Row
              icon={<MonitorSmartphone />}
              title={`${devices} 台在线设备`}
              detail="检查最近登录过的设备"
              href="/account/sessions"
            />
            <Row
              icon={<History />}
              tone="neutral"
              title="账户活动"
              detail="查看最近的安全变动"
              href="/account/activity"
            />
          </Panel>
          <div className="ac-guide">
            <h2>
              <Fingerprint aria-hidden="true" />
              添加备用方式
            </h2>
            <p>在新设备上添加通行密钥。即使忘记密码，也可以使用设备本身的解锁方式。</p>
            <button
              type="button"
              className="ac-link"
              onClick={() => {
                setAddKey(true);
                setPanel("passkey");
              }}
            >
              <ArrowRight aria-hidden="true" />
              添加通行密钥
            </button>
          </div>
        </aside>
      </div>
      {dialog()}
    </>
  );
}
