"use client";

import {
  ChevronRight,
  ChevronsUpDown,
  Info,
  KeyRound,
  Mail,
  Plus,
  UserRound,
  UsersRound,
} from "lucide-react";
import { useRef, useState } from "react";
import type { DisplayStep } from "@/server/provider/presentation";
import { AppTile, AuthHeading } from "./auth-fields";
import { Button } from "./ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./ui/dialog";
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
        {(identity.username || identity.email) && (
          <small>
            <bdi>{identity.username ? `@${identity.username}` : identity.email}</bdi>
          </small>
        )}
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

function GrantHeading({ step, requested }: { step: DisplayStep; requested: boolean }) {
  return (
    <header className="auth-heading grant-heading">
      <AppTile app={step} />
      <div className="grant-origin">
        <bdi>{step.host}</bdi>
        <Dialog>
          <DialogTrigger type="button" aria-label="应用能看到什么？">
            <Info size={18} aria-hidden="true" />
          </DialogTrigger>
          <DialogContent className="auth-dialog">
            <DialogHeader>
              <DialogTitle>应用能看到什么？</DialogTitle>
              <DialogDescription>
                请核对 <bdi>{step.name}</bdi> 的域名 <bdi>{step.host}</bdi>
                。应用只能读取已授权的资料，不会收到你的登录密码或验证码。
              </DialogDescription>
            </DialogHeader>
            <p>你可以在个人中心撤回授权。拒绝本次授权会返回应用，本次登录不会完成。</p>
            <DialogClose className="auth-link">返回授权</DialogClose>
          </DialogContent>
        </Dialog>
      </div>
      <h1>
        {requested ? (
          <>
            允许 <bdi>{step.name}</bdi> 读取这些资料？
          </>
        ) : (
          <>
            继续登录 <bdi>{step.name}</bdi>？
          </>
        )}
      </h1>
    </header>
  );
}

export function AuthorizationCard({ step, disabled, pending, send }: Props) {
  const [shareProfile, setShareProfile] = useState(false);
  const [choose, setChoose] = useState<"initial" | "switch" | undefined>(
    step.choose ? "initial" : undefined,
  );
  const account = useRef<HTMLButtonElement>(null);
  const { identity, scopes } = step;
  if (!identity) return null;
  function togglePicker() {
    setChoose(choose ? undefined : "switch");
    requestAnimationFrame(() => account.current?.focus());
  }
  const row = (
    <button
      type="button"
      ref={account}
      className="account-picker"
      disabled={disabled}
      onClick={togglePicker}
    >
      <span className="account-row">
        <AccountRow identity={identity} />
        {choose && <span className="auth-link">使用此账户</span>}
        <ChevronRight size={16} aria-hidden="true" />
      </span>
      {!choose && (
        <span className="auth-link">
          切换账户 <ChevronsUpDown size={16} aria-hidden="true" />
        </span>
      )}
    </button>
  );
  if (choose)
    return (
      <div className="auth-form">
        <AuthHeading title="选择账户" app={step} />
        {row}
        <Button variant="secondary" disabled={disabled} onClick={() => send("switch")}>
          {pending === "switch" ? <Spinner /> : <Plus size={18} aria-hidden="true" />}使用其他账户
        </Button>
        {choose === "initial" && <p className="auth-hint">取消后将返回应用，本次登录不会完成。</p>}
        <button
          type="button"
          className="auth-link"
          disabled={disabled}
          onClick={() => (choose === "initial" ? send("cancel") : togglePicker())}
        >
          {pending === "cancel" && <Spinner />}
          {choose === "initial" ? "取消" : "返回授权"}
        </button>
      </div>
    );
  const requested = grants.filter((grant) => scopes.includes(grant.scope));
  const shared = grants.filter((grant) => step.shared.includes(grant.scope));
  return (
    <div className="auth-form grant-card">
      <GrantHeading step={step} requested={requested.length > 0} />
      {row}
      {!!shared.length && (
        <p className="auth-hint">已允许共享{shared.map((g) => g.name).join("、")}。</p>
      )}
      {!!requested.length && (
        <ul className="grant-list">
          {requested.map(({ scope, name, detail, icon: Icon }) => (
            <li key={scope}>
              <span className="grant-tile">
                <Icon size={20} aria-hidden="true" strokeWidth={1.65} />
              </span>
              <span className="account-row-content">
                {name}
                <small id={`grant-${scope}`}>
                  {scope === "email" && !identity.email
                    ? "你还没有已验证的邮箱，本次不会共享邮箱地址。"
                    : detail}
                </small>
              </span>
              {scope === "profile" ? (
                <input
                  aria-label={name}
                  aria-describedby="grant-profile"
                  type="checkbox"
                  role="switch"
                  className="profile-switch"
                  disabled={disabled}
                  aria-checked={shareProfile}
                  checked={shareProfile}
                  onChange={(e) => setShareProfile(e.currentTarget.checked)}
                />
              ) : (
                <small className="grant-badge">必需</small>
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="grant-actions">
        <Button
          variant="secondary"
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
