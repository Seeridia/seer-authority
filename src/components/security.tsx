"use client";

import { useState } from "react";
import { Credentials, type PublicKeyInfo } from "./credentials";
import { FactorSettings } from "./factor-settings";
import { Issue, postIdentity, problem } from "./identity-ui";
import { Icon, More, Panel, Row, StatusBadge, Task, TaskActions } from "./portal/common";
import type { Profile } from "./portal/sections";
import { PersonalPreference, SecurityKeys } from "./portal/security-methods";
import { Button } from "./ui/button";
import { DialogFooter } from "./ui/dialog";
import { methodName } from "./verification";
import { Notice } from "./workspace";

type PanelId =
  "github" | "passkey" | "password" | "email" | "factor" | "codes" | "securityKey" | "preference";
function initialPanel(edit: string | undefined, profile: Profile) {
  if (edit === "securityKey" || edit === "preference") return edit;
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
    panel === "factor" ||
    panel === "codes" ||
    (panel === "securityKey" && profile.mfa) ||
    (panel === "preference" && profile.mfa) ||
    (panel === "github" && profile.github);
  function dialog() {
    if (!panel) return null;
    if (profile.changing) return <PendingEmail close={close} profile={profile} />;
    if (
      panel === "github" &&
      profile.github &&
      !profile.confirmed &&
      !profile.password &&
      !profile.passkeys
    ) {
      return (
        <Task
          icon="github-dialog"
          title="暂时不能解除关联"
          close={close}
          description={
            profile.mail
              ? "GitHub 是你唯一的登录方式。请先验证联系邮箱并设置密码。"
              : "GitHub 是你唯一的登录方式。可以先添加通行密钥作为备用方式。"
          }
        >
          <DialogFooter>
            <Button variant="outline" onClick={close}>
              取消
            </Button>
            <Button onClick={() => setPanel(profile.mail ? "email" : "passkey")}>
              {profile.mail ? "验证邮箱" : "添加通行密钥"}
            </Button>
          </DialogFooter>
        </Task>
      );
    }
    if (
      (needsAnchor && (!profile.confirmed || !profile.password)) ||
      (panel === "email" && profile.confirmed && !profile.password) ||
      (panel === "github" && !profile.password)
    ) {
      const needMail = !profile.confirmed;
      return (
        <Task
          title={needMail ? "请先确认联系邮箱" : "请先设置登录密码"}
          description={
            needMail
              ? "为避免失去账户访问权限，此操作需要已确认的邮箱和登录密码。"
              : "此操作需要使用密码确认身份。设置密码后，原有登录方式仍然有效。"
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
    if (panel === "preference")
      return <PersonalPreference profile={profile} close={close} open={setPanel} />;
    if (panel === "securityKey")
      return <SecurityKeys profile={profile} close={close} open={setPanel} />;
    if (panel === "factor" || panel === "codes") {
      return <FactorSettings mode={panel} profile={profile} back={close} onCodes={onCodes} />;
    }
    return (
      <Credentials provider={panel} profile={profile} keys={keys} addKey={addKey} back={close} />
    );
  }
  const { securityKeys, preference, platformDefault, preferred } = profile.verification;
  const preferredName = methodName[preference];
  const summary =
    preference === "Default"
      ? `跟随平台默认，当前默认使用${methodName[platformDefault]}。`
      : `优先使用${preferredName}。`;
  const onlyGithub = profile.github && !profile.password && !profile.passkeys && !profile.confirmed;
  const openKey = () => {
    setAddKey(true);
    setPanel("passkey");
  };
  return (
    <>
      <div className="ac-heading">
        <h1>登录与安全</h1>
        <a className="ac-link" href="/account/security?edit=check">
          安全检查
        </a>
      </div>
      {profile.changing && (
        <>
          <Notice message="新邮箱待确认，当前已暂停应用授权。请检查新邮箱。" />
          <Button variant="outline" onClick={() => setPanel("email")}>
            查看邮箱变更
          </Button>
        </>
      )}
      <div className="ac-columns ac-security">
        <div className="ac-stack">
          <Panel title="登录方式">
            <div className="ac-rows">
              {(profile.githubAvailable || profile.github) && (
                <Row
                  icon={<Icon name="github" />}
                  tone={profile.github ? "success" : "info"}
                  title="GitHub"
                  detail={profile.github ? "可以使用 GitHub 登录" : "关联后可以使用 GitHub 登录。"}
                  trailing={
                    <StatusBadge tone={profile.github ? "success" : "info"}>
                      {profile.github ? "已关联" : "关联"}
                    </StatusBadge>
                  }
                  onClick={() => setPanel("github")}
                />
              )}
              {(profile.mail || profile.changing || profile.confirmed) && (
                <Row
                  icon={<Icon name="mail" />}
                  title="邮箱验证码"
                  detail={
                    profile.changing ? "等待确认新邮箱" : profile.email || "添加后可用于同页登录。"
                  }
                  trailing={
                    <StatusBadge tone={profile.confirmed ? "success" : "info"}>
                      {profile.changing ? "查看" : profile.confirmed ? "已验证" : "验证邮箱"}
                    </StatusBadge>
                  }
                  onClick={profile.mail || profile.changing ? () => setPanel("email") : undefined}
                />
              )}
              <Row
                icon={<Icon name="fingerprint" />}
                title="通行密钥"
                detail={
                  keys.length
                    ? `${keys.length} 枚 · ${keys[0]?.name}`
                    : "使用指纹、面容或设备密码。"
                }
                trailing={<StatusBadge tone="info">{keys.length ? "管理" : "添加"}</StatusBadge>}
                onClick={() => setPanel("passkey")}
              />
              <Row
                icon={<Icon name="key" />}
                title="登录密码"
                detail={profile.password ? "已设置登录密码。" : "无需设置密码也可登录。"}
                trailing={
                  <StatusBadge tone="info">{profile.password ? "修改" : "设置"}</StatusBadge>
                }
                onClick={() => setPanel("password")}
              />
            </div>
          </Panel>
          <Panel title="双重验证">
            <div className="ac-rows">
              <Row
                icon={<Icon name="shield" />}
                title="一次性密码"
                detail="使用身份验证器生成的 6 位数字。"
                trailing={
                  <StatusBadge tone={profile.mfa ? "success" : "info"}>
                    {profile.mfa ? "更换" : "设置"}
                  </StatusBadge>
                }
                onClick={() => setPanel("factor")}
              />
              <Row
                icon={<Icon name="key" />}
                title="安全密钥"
                detail={
                  securityKeys.length
                    ? `已绑定 ${securityKeys.length} 把密钥 · ${securityKeys[0]?.name}`
                    : "使用已绑定的硬件密钥确认身份。"
                }
                trailing={
                  <StatusBadge tone="info">{securityKeys.length ? "管理" : "设置"}</StatusBadge>
                }
                onClick={() => setPanel("securityKey")}
              />
              <div className="ac-mobile">
                <Row
                  icon={<Icon name="shield" />}
                  title="首选验证方式"
                  trailing={<StatusBadge tone="info">{preferredName}</StatusBadge>}
                  onClick={() => setPanel("preference")}
                />
              </div>
              {profile.mfa && (
                <Row
                  icon={<Icon name="key" />}
                  title="恢复码"
                  detail="更新后，原来的恢复码将全部失效。"
                  trailing={<StatusBadge tone="info">重新生成</StatusBadge>}
                  onClick={() => setPanel("codes")}
                />
              )}
            </div>
          </Panel>
          <a className="ac-mobile ac-link" href="/account/overview">
            返回首页
          </a>
        </div>
        <aside className="ac-stack ac-desktop">
          <Panel title="首选验证方式">
            <p>
              {summary}
              {!profile.mfa
                ? "请先设置一次性密码。"
                : !preferred
                  ? "当前没有可用的验证方式，请稍后再试或使用恢复码。"
                  : securityKeys.length
                    ? "验证时可临时切换。"
                    : "未绑定安全密钥时使用一次性密码。"}
            </p>
            <button type="button" className="ac-link" onClick={() => setPanel("preference")}>
              更改首选方式
              <Icon name="arrow" />
            </button>
          </Panel>
          <Panel title="保护你的账户">
            <p>
              {onlyGithub
                ? "如果无法使用 GitHub，你将无法登录。建议再添加一种登录方式。"
                : profile.mfa
                  ? "已开启双重验证。请妥善保存恢复码。"
                  : "在受信任的设备上添加通行密钥，也可以使用设备解锁方式登录。"}
            </p>
            {keys.length < 10 && (
              <button className="ac-link" type="button" onClick={openKey}>
                添加通行密钥
                <Icon name="arrow" />
              </button>
            )}
          </Panel>
          <Panel title="登录记录">
            <p>当前有 {devices} 台在线设备。发现陌生设备？请先结束该设备的会话。</p>
            <More href="/account/sessions">查看设备</More>
          </Panel>
        </aside>
      </div>
      {dialog()}
    </>
  );
}
