"use client";

import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useResource } from "@/components/workspace";
import { RecentActivity } from "./activity";
import { AppShortcuts } from "./applications";
import { Icon, Initial, More, Panel, Row, shortTime } from "./common";
import { type Device, type Profile, soleConnection } from "./sections";

export function Overview({ profile, welcome }: { profile: Profile; welcome: boolean }) {
  const sessions = useResource<{ items: Device[] }>("me/sessions");
  const latest = sessions.data?.items
    .filter((d) => !d.current && Date.parse(d.createdAt) > Date.now() - 86400_000)
    .sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt))[0];
  const [joined, setJoined] = useState(welcome);
  useEffect(() => {
    if (history.state?.dismissedWelcome) setJoined(false);
  }, []);
  const only = soleConnection(profile);
  const email = profile.mail && !profile.confirmed;
  const backup = `/account/security?edit=${email ? "email" : "passkey"}`;
  return (
    <>
      <header className="ac-hero">
        <div>
          <Initial name={profile.name} avatar={profile.avatar} />
          <h1>
            <bdi>{profile.name}</bdi>
          </h1>
          <p>
            <bdi>{profile.username ? `@${profile.username}` : profile.email}</bdi>
          </p>
          <More href="/account/profile">编辑个人资料</More>
        </div>
        <div className="ac-art" aria-hidden="true" />
      </header>
      <AppShortcuts />
      <div className="ac-columns ac-home">
        <RecentActivity connections={profile.connections} />
        <div className="ac-alerts">
          {latest && (
            <Panel title="安全提醒">
              <Row
                href="/account/security?edit=check"
                title="查看新设备"
                icon={<Icon name="monitor" />}
                detail={`${shortTime(latest.createdAt)} · ${latest.label}`}
              />
            </Panel>
          )}
          {only ? (
            <Panel title="添加备用登录方式" className="ac-backup">
              <p>
                目前只能用 <bdi>{only.label}</bdi> 登录。
                {email && "验证邮箱后，也能用邮箱验证码登录。"}
              </p>
              <a className="ac-link ac-mobile" href={backup}>
                {email ? "添加邮箱" : "添加通行密钥"}
                <Icon name="arrow" />
              </a>
              <Button className="ac-desktop" nativeButton={false} render={<a href={backup} />}>
                <Icon name={email ? "mail-action" : "fingerprint"} />
                {email ? "验证邮箱" : "添加通行密钥"}
              </Button>
              <a className="ac-link" href="/account/security?edit=password">
                设置登录密码
              </a>
              {joined ? (
                <button
                  className="ac-link"
                  type="button"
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
              ) : (
                <a className="ac-link ac-desktop" href="/account/apps">
                  先查看应用
                </a>
              )}
            </Panel>
          ) : (
            <Panel title="登录与安全" className="ac-desktop">
              <p>
                {profile.mfa
                  ? "已开启双重验证。你可以查看已登录的设备和关联应用。"
                  : "设置验证器后，登录时还需输入一次性密码。"}
              </p>
              <More href={profile.mfa ? "/account/sessions" : "/account/security?edit=factor"}>
                {profile.mfa ? "查看设备" : "开启双重验证"}
              </More>
            </Panel>
          )}
        </div>
      </div>
      <nav aria-label="账户快捷操作" className="ac-mobile ac-rows">
        <Row icon={<Icon name="fingerprint" />} title="登录与安全" href="/account/security" />
        <Row icon={<Icon name="monitor" />} title="设备与会话" href="/account/sessions" />
        <Row icon={<Icon name="link" />} title="资料授权" href="/account/consents" />
      </nav>
    </>
  );
}
