"use client";

import {
  ChevronRight,
  ContactRound,
  Link2,
  Mail,
  PanelsTopLeft,
  UserRound,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { AuthHeading } from "./auth-fields";
import { Button } from "./ui/button";
import { Spinner } from "./ui/spinner";

type Identity = NonNullable<DisplayStep["identity"]>;
export function AccountRow({ identity }: { identity: Identity }) {
  return (
    <>
      <span className="login-avatar" aria-hidden="true">
        {Array.from(identity.name)[0] ?? "S"}
      </span>
      <span className="account-row-content">
        <bdi>{identity.name}</bdi>
        <small>{[identity.username, identity.email].filter(Boolean).join("  ·  ")}</small>
      </span>
    </>
  );
}
const grants = [
  {
    scope: "openid",
    icon: UserRound,
    name: "账户标识",
    detail: "识别你的 SEER 账户，让你可以再次登录。",
  },
  { scope: "profile", icon: ContactRound, name: "基本资料", detail: "读取你的显示名称和用户名。" },
  { scope: "email", icon: Mail, name: "邮箱地址", detail: "读取邮箱地址及其验证状态。" },
  {
    scope: "groups",
    icon: UsersRound,
    name: "应用管理组",
    detail: "确认你在这个应用的管理组成员身份。",
  },
];
type Props = {
  step: DisplayStep;
  disabled: boolean;
  pending?: string;
  send: (action: "cancel" | "switch" | "consent", payload?: Record<string, unknown>) => void;
};
export function AuthorizationCard({ step, disabled, pending, send }: Props) {
  const [choose, setChoose] = useState(step.choose);
  const { identity, name, host, scopes } = step;
  if (!identity) return null;
  const target = (
    <>
      <bdi>{name}</bdi> · <bdi>{host}</bdi>
    </>
  );
  if (choose)
    return (
      <div className="auth-form">
        <AuthHeading title="选择登录账户">继续前往 {target}</AuthHeading>
        <div className="account-choices">
          <button type="button" disabled={disabled} onClick={() => setChoose(false)}>
            <AccountRow identity={identity} />
            <ChevronRight size={17} aria-hidden="true" />
          </button>
          <button type="button" disabled={disabled} onClick={() => send("switch")}>
            <span className="account-new">
              <UserRound size={18} aria-hidden="true" />
            </span>
            <span className="account-row-content">
              使用其他账户<small>返回登录，重新选择登录方式</small>
            </span>
            {pending === "switch" ? <Spinner /> : <ChevronRight size={17} aria-hidden="true" />}
          </button>
        </div>
        <button
          type="button"
          className="auth-link"
          disabled={disabled}
          onClick={() => (step.choose ? send("cancel") : setChoose(false))}
        >
          取消
        </button>
      </div>
    );
  return (
    <div className="auth-form grant-card">
      <div className="grant-pair" aria-hidden="true">
        <span className="login-avatar">{Array.from(identity.name)[0] ?? "S"}</span>
        <Link2 size={18} />
        <span className="grant-tile">
          <PanelsTopLeft size={22} />
        </span>
      </div>
      <AuthHeading title={`${name} 请求访问`}>
        使用{" "}
        <bdi>
          {identity.name}
          {identity.username && identity.username !== identity.name
            ? `（${identity.username}）`
            : ""}
        </bdi>{" "}
        登录，
        <bdi>{host}</bdi> 将获得以下信息。
      </AuthHeading>
      <ul className="grant-list">
        {grants
          .filter((grant) => scopes.includes(grant.scope))
          .map(({ scope, name, detail, icon: Icon }) => (
            <li key={scope}>
              <span className="grant-tile">
                <Icon size={18} aria-hidden="true" />
              </span>
              <span className="account-row-content">
                {name}
                <small>
                  {scope === "email" && !identity.email
                    ? "你还没有已验证的邮箱，本次不会分享邮箱地址。"
                    : detail}
                </small>
              </span>
              {scope === "openid" && <span className="grant-badge">必需</span>}
            </li>
          ))}
      </ul>
      <p className="auth-note">你可以在个人中心的「应用」中随时撤回授权。</p>
      <div className="grant-actions">
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => send("consent", { accept: false })}
        >
          {pending === "decline" && <Spinner />}拒绝
        </Button>
        <Button disabled={disabled} onClick={() => send("consent", { accept: true })}>
          {pending === "consent" && <Spinner />}允许并继续
        </Button>
      </div>
      <button
        className="auth-link"
        type="button"
        disabled={disabled}
        onClick={() => setChoose(true)}
      >
        使用其他账户
      </button>
    </div>
  );
}
