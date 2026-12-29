"use client";

import { ChevronRight, KeyRound, Mail, Plus, UserRound, UsersRound } from "lucide-react";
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
        <small>{identity.username ? `@${identity.username}` : identity.email}</small>
      </span>
    </>
  );
}

const grants = [
  { scope: "openid", icon: KeyRound, name: "账户标识", detail: "用于识别你的账户。" },
  {
    scope: "profile",
    icon: UserRound,
    name: "名称和头像",
    detail: "可选。开启后也会共享用户名。",
  },
  { scope: "email", icon: Mail, name: "邮箱地址", detail: "读取邮箱地址及其验证状态。" },
  {
    scope: "groups",
    icon: UsersRound,
    name: "应用权限组",
    detail: "只共享此应用要求的权限组标识。",
  },
];

type Props = {
  step: DisplayStep;
  disabled: boolean;
  pending?: string;
  send: (action: "cancel" | "switch" | "consent", payload?: Record<string, unknown>) => void;
};

export function AuthorizationCard({ step, disabled, pending, send }: Props) {
  const [shareProfile, setShareProfile] = useState(false);
  const [choose, setChoose] = useState(step.choose);
  const { identity, name, host, scopes } = step;
  if (!identity) return null;
  const row = (
    <button
      type="button"
      className="account-row"
      disabled={disabled}
      onClick={() => setChoose(!choose)}
    >
      <AccountRow identity={identity} />
      <ChevronRight size={16} aria-hidden="true" />
    </button>
  );
  if (choose)
    return (
      <div className="auth-form">
        <AuthHeading title="选择账户">
          继续访问 <bdi>{name}</bdi> · <bdi>{host}</bdi>
        </AuthHeading>
        {row}
        <Button variant="outline" disabled={disabled} onClick={() => send("switch")}>
          {pending === "switch" ? <Spinner /> : <Plus size={18} aria-hidden="true" />}使用其他账户
        </Button>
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
  const requested = grants.filter((grant) => scopes.includes(grant.scope));
  return (
    <div className="auth-form grant-card">
      <AuthHeading title={requested.length ? `允许 ${name} 读取这些资料？` : `继续登录 ${name}？`}>
        <bdi>{host}</bdi>
      </AuthHeading>
      {row}
      {requested.length > 0 && !!step.shared.length && (
        <p className="auth-hint">
          已允许共享
          {grants
            .filter((g) => step.shared.includes(g.scope))
            .map((g) => g.name)
            .join("、")}
          。
        </p>
      )}
      {!!requested.length && (
        <ul className="grant-list">
          {requested.map(({ scope, name, detail, icon: Icon }) => (
            <li key={scope}>
              <span className="grant-tile">
                <Icon size={18} aria-hidden="true" />
              </span>
              <span className="account-row-content">
                {name}
                <small>
                  {scope === "email" && !identity.email
                    ? "你还没有已验证的邮箱，本次不会共享邮箱地址。"
                    : detail}
                </small>
              </span>
              {scope === "profile" ? (
                <input
                  aria-label={name}
                  type="checkbox"
                  role="switch"
                  className="profile-switch"
                  disabled={disabled}
                  aria-checked={shareProfile}
                  checked={shareProfile}
                  onChange={(e) => setShareProfile(e.currentTarget.checked)}
                />
              ) : (
                <small>必需</small>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="grant-actions">
        <Button
          variant="outline"
          disabled={disabled}
          onClick={() => send("consent", { accept: false })}
        >
          {pending === "decline" && <Spinner />}拒绝本次授权
        </Button>
        <Button
          disabled={disabled}
          onClick={() =>
            send("consent", {
              accept: true,
              shareProfile: scopes.includes("profile") ? shareProfile : undefined,
            })
          }
        >
          {pending === "consent" && <Spinner />}允许并继续
        </Button>
      </div>
    </div>
  );
}
