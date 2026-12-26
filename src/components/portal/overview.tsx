"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { RecentActivity } from "./activity";
import { AppShortcuts } from "./applications";
import { Icon, More, Panel, Row } from "./common";
import type { Profile } from "./sections";

export function Overview({ profile, welcome }: { profile: Profile; welcome: boolean }) {
  const [joined, setJoined] = useState(welcome);
  const githubOnly =
    profile.github &&
    !profile.password &&
    !profile.passkeys &&
    !(profile.confirmed && profile.mail);
  const email = profile.mail && !profile.confirmed;
  const backup = `/account/security?edit=${email ? "email" : "passkey"}`;
  return (
    <>
      <header className="ac-hero">
        <div>
          <h1>
            你好，<bdi>{profile.name}</bdi>
          </h1>
          <p>
            <bdi>{profile.username ? `@${profile.username}` : profile.email}</bdi>
            {profile.github && <span className="ac-desktop">　·　已关联 GitHub</span>}
          </p>
          <More href="/account/profile">编辑个人资料</More>
        </div>
        <div className="ac-art" aria-hidden="true" />
      </header>
      <AppShortcuts />
      <div className="ac-columns ac-home">
        <RecentActivity />
        {githubOnly ? (
          <Panel title="添加备用登录方式" className="ac-backup">
            <p>
              {email
                ? "仅绑定了 GitHub。添加邮箱后，也可以用验证码登录。"
                : "你目前只能用 GitHub 登录。添加通行密钥后，也可以用设备解锁方式登录。"}
            </p>
            <a className="ac-link ac-mobile" href={backup}>
              {email ? "添加邮箱" : "添加通行密钥"}
              <Icon name="arrow" />
            </a>
            <Button className="ac-desktop" nativeButton={false} render={<a href={backup} />}>
              <Icon name={email ? "mail-action" : "fingerprint"} />
              {email ? "验证邮箱" : "添加通行密钥"}
            </Button>
            {joined ? (
              <button
                className="ac-link"
                type="button"
                onClick={() => {
                  history.replaceState(history.state, "", "/account/overview");
                  setJoined(false);
                }}
              >
                进入概览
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
                ? "已开启双重验证。你可以检查设备和应用的登录状态。"
                : "添加验证器，登录时再输入一次动态码。"}
            </p>
            <More href={profile.mfa ? "/account/sessions" : "/account/security?edit=factor"}>
              {profile.mfa ? "查看设备" : "开启双重验证"}
            </More>
          </Panel>
        )}
      </div>
      <nav aria-label="账户快捷操作" className="ac-mobile ac-rows">
        <Row icon={<Icon name="fingerprint" />} title="登录与安全" href="/account/security" />
        <Row icon={<Icon name="monitor" />} title="设备与会话" href="/account/sessions" />
        <Row icon={<Icon name="link" />} title="资料授权" href="/account/consents" />
      </nav>
    </>
  );
}
