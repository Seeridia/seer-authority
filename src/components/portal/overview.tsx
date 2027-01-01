"use client";

import { ChevronsUpDown, Monitor, Pencil, ShieldCheck, UserRoundCheck } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { Loading } from "@/components/workspace";
import { RecentActivity } from "./activity";
import { AppShortcuts } from "./applications";
import {
  AccountRows,
  ConnectionIcon,
  Icon,
  Initial,
  More,
  Panel,
  Row,
  StatusBadge,
  shortTime,
} from "./common";
import { type Device, type Profile, soleConnection } from "./sections";
import { deviceIcon, useSessions } from "./use-sessions";

function SecurityReminders({
  profile,
  latest,
  welcome,
}: {
  profile: Profile;
  latest?: Device;
  welcome: boolean;
}) {
  const [joined, setJoined] = useState(welcome);
  useEffect(() => {
    if (history.state?.dismissedWelcome) setJoined(false);
  }, []);
  const only = !profile.changing && soleConnection(profile);
  const suggestFactor = !profile.changing && !only && !profile.mfa && profile.password;
  const email = profile.mail && !profile.confirmed;
  const count = [latest, profile.changing, only, suggestFactor].filter(Boolean).length;
  return (
    <aside className="ac-alerts">
      <div className="ac-heading">
        <h2>
          <ShieldCheck aria-hidden size={20} />
          安全提醒
        </h2>
        {count > 0 && <span>{count}</span>}
      </div>
      <div className="ac-reminders">
        {latest && (
          <Row
            href="/account/sessions"
            title="查看新设备"
            icon={<Icon name={deviceIcon(latest.label)} />}
            detail={`${latest.label} · ${shortTime(latest.createdAt)}`}
          />
        )}
        {profile.changing && (
          <Row
            icon={<Icon name="mail" />}
            title="请确认新邮箱"
            href="/account/security?edit=email"
            detail="确认前，暂时无法授权应用或更改安全设置。"
          />
        )}
        {only && (
          <div className="ac-backup">
            <h3>
              <Row
                icon={<Icon name={email ? "mail" : "fingerprint"} />}
                title="添加备用登录方式"
                detail={
                  <>
                    目前只能用 <bdi>{only.label}</bdi> 登录。
                  </>
                }
                href={`/account/security?edit=${email ? "email" : "passkey"}`}
                label="添加备用登录方式"
              />
            </h3>
            <div className="ac-backup-actions">
              <a className="ac-link" href="/account/security?edit=password">
                设置登录密码
              </a>
              {joined && (
                <button
                  type="button"
                  className="ac-link"
                  onClick={() => {
                    history.replaceState(
                      { ...history.state, dismissedWelcome: true },
                      "",
                      "/account/overview",
                    );
                    setJoined(false);
                  }}
                >
                  暂不添加
                </button>
              )}
            </div>
          </div>
        )}
        {suggestFactor && (
          <Row
            icon={<Icon name="shield" />}
            title="开启双重验证"
            detail="用密码登录时，再验证一次身份。"
            href="/account/security?edit=factor"
          />
        )}
        {!count && (
          <Row
            icon={<Icon name="shield" />}
            title="安全检查"
            detail="核对登录方式、设备与恢复选项。"
            href="/account/security?edit=check"
          />
        )}
      </div>
    </aside>
  );
}

export function Overview({
  profile,
  welcome,
  switchAccount,
}: {
  profile: Profile;
  welcome: boolean;
  switchAccount: () => void;
}) {
  const { resource, current, others, latest } = useSessions();
  const linked = profile.connections.find((method) => method.bound && method.enabled);
  const devices = current ? [current, ...others] : others;
  return (
    <div className="ac-home">
      <section className="ac-hero">
        <div className="ac-member">
          <Initial name={profile.name} avatar={profile.avatar} />
          <div>
            <h2>
              <bdi>{profile.name}</bdi>
            </h2>
            <p>
              <bdi>{profile.username ? `@${profile.username}` : profile.email}</bdi>
            </p>
          </div>
          <Button
            nativeButton={false}
            render={<a href="/account/profile" aria-label="编辑个人资料" />}
          >
            <Pencil aria-hidden />
            编辑资料
          </Button>
        </div>
        <div className="ac-switch">
          {linked && (
            <span>
              <ConnectionIcon id={linked.id} />
              已关联 {linked.label}
            </span>
          )}
          <button type="button" onClick={switchAccount}>
            <ChevronsUpDown aria-hidden />
            切换账户
          </button>
        </div>
        <nav aria-label="账户快捷操作" className="ac-quick">
          <a href="/account/security">
            <ShieldCheck aria-hidden />
            登录与安全
          </a>
          <a href="/account/sessions">
            <Monitor aria-hidden />
            设备与会话
          </a>
          <a href="/account/consents">
            <UserRoundCheck aria-hidden />
            资料授权
          </a>
        </nav>
      </section>
      <SecurityReminders profile={profile} latest={latest} welcome={welcome} />
      {!profile.changing && <AppShortcuts />}
      <RecentActivity connections={profile.connections} />
      <Panel
        title="设备与会话"
        className="ac-devices-summary"
        action={<More href="/account/sessions">管理</More>}
      >
        <Loading {...resource} skeleton={<AccountRows count={2} badge />}>
          {resource.data && (
            <div className="ac-rows">
              {devices.slice(0, 3).map((device) => (
                <Row
                  key={device.id}
                  href="/account/sessions"
                  icon={<Icon name={deviceIcon(device.label)} />}
                  title={<bdi>{device.label}</bdi>}
                  detail={shortTime(device.createdAt) + " 登录"}
                  trailing={
                    device.current ? (
                      <StatusBadge>本机</StatusBadge>
                    ) : device === latest ? (
                      <StatusBadge tone="info">新设备</StatusBadge>
                    ) : null
                  }
                />
              ))}
            </div>
          )}
        </Loading>
        {others.length > 0 && (
          <Button
            nativeButton={false}
            variant="secondary"
            render={<a href="/account/sessions#others" />}
          >
            管理其他会话（{others.length}）
          </Button>
        )}
      </Panel>
    </div>
  );
}
