"use client";

import { useState } from "react";
import { Credentials, type PublicKeyInfo } from "./credentials";
import { FactorSettings } from "./factor-settings";
import { connectionAction, Issue, postIdentity, problem } from "./identity-ui";
import {
  ConnectionIcon,
  Icon,
  More,
  Panel,
  Row,
  StatusBadge,
  Task,
  TaskActions,
} from "./portal/common";
import { type AccountConnection, hasBackup, type Profile, soleConnection } from "./portal/sections";
import { PersonalPreference, SecurityKeys } from "./portal/security-methods";
import { Button } from "./ui/button";
import { methodName } from "./verification";
import { Notice } from "./workspace";

type PanelId =
  | AccountConnection
  | "passkey"
  | "password"
  | "email"
  | "factor"
  | "codes"
  | "securityKey"
  | "preference";
function initialPanel(edit: string | undefined, profile: Profile) {
  if (edit === "securityKey" || edit === "preference") return edit;
  if (edit === "password" || edit === "factor" || edit === "passkey") return edit;
  if (edit === "email" && (profile.mail || profile.changing)) return edit;
  if (edit === "codes" && profile.mfa) return edit;
  return profile.connections.find(
    ({ id, bound, enabled }) => (enabled || bound) && edit === `connection-${id}`,
  );
}

function ConnectionTask({
  connection,
  close,
}: {
  connection: AccountConnection;
  close: () => void;
}) {
  const [busy, setBusy] = useState(false);
  const { id, label, bound } = connection;
  return (
    <Task
      title={bound ? `解除 ${label} 关联` : `关联 ${label}`}
      description={
        bound
          ? "请先用其他登录方式验证当前账户。确认解除后，将无法再用这个平台账号登录。"
          : "请先验证当前账户，再授权要关联的平台账号。最后一步需要你确认。"
      }
      close={close}
      busy={busy}
    >
      <form
        method="post"
        onSubmit={(event) => {
          event.preventDefault();
          if (busy) return;
          setBusy(true);
          void connectionAction({
            action: "begin",
            target: id,
            operation: bound ? "unlink" : "link",
            portal: true,
          });
        }}
      >
        <TaskActions busy={busy} cancel={close} label="继续验证" />
      </form>
    </Task>
  );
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
          ? "请在申请更换邮箱的浏览器中撤销申请，或刷新页面查看当前状态。"
          : problem(result.status),
      );
      setBusy(false);
    }
  }
  if (retry)
    return <Credentials provider="email" profile={profile} keys={[]} addKey={false} back={close} />;
  return (
    <Task
      title={confirm ? "撤销邮箱更换申请？" : "请先确认新邮箱"}
      close={close}
      busy={busy}
      description={
        confirm
          ? "撤销后，确认链接会失效，原邮箱保持不变。"
          : "请打开新邮箱中的确认链接。确认前，暂时无法授权应用或更改安全设置。确认后请重新登录。"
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
          <TaskActions cancel={() => setConfirm(false)} busy={busy} label="撤销申请" destructive />
        </form>
      ) : (
        <div className="flex flex-wrap justify-end gap-3">
          {profile.password && profile.mail && (
            <Button variant="link" onClick={() => setRetry(true)}>
              重新填写邮箱
            </Button>
          )}
          <Button variant="outline" onClick={() => setConfirm(true)}>
            撤销更换申请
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
  result,
  onCodes,
}: {
  profile: Profile;
  keys: PublicKeyInfo[];
  devices: number;
  edit?: string;
  result?: "linked" | "unlinked";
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
    (panel === "preference" && profile.mfa);
  function dialog() {
    if (!panel) return null;
    if (profile.changing) return <PendingEmail close={close} profile={profile} />;
    if (typeof panel === "object") {
      if (!panel.bound || hasBackup(profile, panel.id))
        return <ConnectionTask connection={panel} close={close} />;
      return (
        <Task
          title="暂时不能解除关联"
          close={close}
          description={`解除 ${panel.label} 关联前，请先添加一种可用的备用登录方式。`}
        >
          <div className="grid gap-2">
            <Button variant="outline" onClick={() => setPanel("passkey")}>
              添加通行密钥
            </Button>
            {profile.mail && (
              <Button variant="outline" onClick={() => setPanel("email")}>
                验证邮箱
              </Button>
            )}
            <Button onClick={() => setPanel("password")}>设置密码</Button>
          </div>
        </Task>
      );
    }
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
              ? "为避免无法登录，请先验证联系邮箱并设置密码。"
              : "这项操作需要用密码确认身份。设置后仍可用原来的方式登录。"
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
      ? `跟随平台设置，当前首选${methodName[platformDefault]}。`
      : `优先使用${preferredName}。`;
  const only = soleConnection(profile);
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
      {result === "linked" && <Notice message="已关联平台账号。下次登录时可以直接使用。" />}
      {result === "unlinked" && (
        <Notice message="已解除关联。如需更换账号，请在下方选择平台，重新关联。" />
      )}
      {profile.changing && (
        <>
          <Notice message="请确认新邮箱。确认前，新的应用授权会暂停。" />
          <Button variant="outline" onClick={() => setPanel("email")}>
            查看邮箱变更
          </Button>
        </>
      )}
      <div className="ac-columns ac-security">
        <div className="ac-stack">
          <Panel title="登录方式">
            <div className="ac-rows">
              {profile.connections.map((connection) => {
                const { id, label, enabled, bound } = connection;
                const tone = !enabled ? "neutral" : bound ? "success" : "info";
                return (
                  <Row
                    key={id}
                    icon={<ConnectionIcon id={id} />}
                    tone={tone}
                    title={<bdi>{label}</bdi>}
                    detail={
                      !enabled
                        ? "登录暂不可用"
                        : bound
                          ? `可以使用 ${label} 登录`
                          : `关联后可以使用 ${label} 登录。`
                    }
                    trailing={
                      <StatusBadge tone={tone}>
                        {bound ? "已关联" : enabled ? "关联" : "未启用"}
                      </StatusBadge>
                    }
                    onClick={bound || enabled ? () => setPanel(connection) : undefined}
                  />
                );
              })}
              {(profile.mail || profile.changing || profile.confirmed) && (
                <Row
                  icon={<Icon name="mail" />}
                  title="邮箱验证码"
                  detail={
                    profile.changing
                      ? "等待确认新邮箱"
                      : profile.email || "验证邮箱后，可用邮件中的验证码登录。"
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
                    : "绑定硬件密钥后，可用它确认身份。"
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
              {only
                ? `${only.label} 是你唯一的登录方式。建议再添加一种备用方式。`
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
            <p>当前有 {devices} 个登录会话。发现陌生设备？请结束该设备的会话。</p>
            <More href="/account/sessions">查看设备</More>
          </Panel>
        </aside>
      </div>
      {dialog()}
    </>
  );
}
