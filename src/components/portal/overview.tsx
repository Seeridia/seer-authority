"use client";

import {
  ChevronRight,
  Fingerprint,
  History,
  LockKeyhole,
  LogOut,
  Mail,
  MonitorSmartphone,
  ShieldCheck,
  UserRoundCog,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { RecentActivity } from "./activity";
import { AppShortcuts } from "./applications";
import { Detail, GithubMark, Initial, Note, Panel, Row, StatusBadge, Tile } from "./common";
import { DeviceSummary } from "./devices";
import type { Profile } from "./sections";

function AccountCard({ profile, welcome = false }: { profile: Profile; welcome?: boolean }) {
  return (
    <Panel className={welcome ? "ac-account-card" : "ac-account-card ac-mobile"}>
      <div className="ac-art" aria-hidden="true" />
      <a href="/account/profile" aria-label="查看个人资料">
        <Initial name={profile.name} />
        <Detail
          title={<bdi>{profile.name}</bdi>}
          detail={
            welcome ? (
              "GitHub 登录"
            ) : (
              <bdi className="font-mono">{profile.username || profile.email}</bdi>
            )
          }
        />
        <ChevronRight className="ac-chevron" aria-hidden="true" />
      </a>
    </Panel>
  );
}

function Welcome({
  profile,
  done,
  logout,
}: {
  profile: Profile;
  done: () => void;
  logout: () => void;
}) {
  return (
    <div className="ac-welcome ac-stack">
      <div className="ac-mobile ac-joined">
        <Initial name={profile.name} />
        <Detail title={<bdi>{profile.name}</bdi>} detail="SEER 个人账户" />
        <StatusBadge>已登录</StatusBadge>
      </div>
      <header className="ac-page-heading">
        <div>
          <h1>欢迎加入 SEER</h1>
          <p>账户已经可以使用。你可以随时添加其他登录方式，或只使用 GitHub。</p>
        </div>
        <span className="ac-desktop">
          <StatusBadge>已登录</StatusBadge>
        </span>
      </header>
      <div className="ac-columns">
        <div className="ac-stack ac-desktop">
          <AccountCard profile={profile} welcome />
          <aside className="ac-guide">
            <h2>
              <ShieldCheck aria-hidden="true" />
              保留可用的登录方式
            </h2>
            <p>无需设置密码即可使用 GitHub 登录。若要解除关联，请先确认邮箱并设置密码。</p>
          </aside>
        </div>
        <div className="ac-stack">
          <div className="ac-heading ac-desktop">
            <h2>登录方式与安全</h2>
            <a className="ac-link" href="/account/security">
              查看设置摘要
            </a>
          </div>
          <Panel className="ac-list">
            <Row
              icon={<GithubMark />}
              tone="neutral"
              title="GitHub"
              detail="已关联"
              href="/account/security?edit=github"
            />
            <Row
              icon={<Fingerprint />}
              title="通行密钥"
              detail="未添加"
              href="/account/security?edit=passkey"
            />
            <Row
              icon={<LockKeyhole />}
              tone="neutral"
              title="登录密码"
              detail="未设置"
              href="/account/security?edit=password"
            />
            <Row
              icon={<Mail />}
              title="联系邮箱"
              detail={profile.changing ? "等待确认" : "未添加"}
              href={profile.mail ? "/account/security?edit=email" : "/account/profile"}
            />
            <Row
              icon={<ShieldCheck />}
              tone="success"
              title="双重验证"
              detail="未开启"
              href="/account/security?edit=factor"
            />
          </Panel>
          <div className="ac-heading ac-next">
            <div className="ac-desktop">
              <Note>更改凭据前需要再次确认身份。</Note>
            </div>
            <Button variant="link" onClick={done}>
              进入概览
            </Button>
          </div>
        </div>
      </div>
      <Button variant="link" className="ac-mobile ac-logout" onClick={logout}>
        <LogOut aria-hidden="true" />
        退出登录
      </Button>
    </div>
  );
}

export function Overview({
  profile,
  logout,
  welcome: initialWelcome,
}: {
  profile: Profile;
  logout: () => void;
  welcome: boolean;
}) {
  const [greeting, setGreeting] = useState("你好");
  const [welcome, setWelcome] = useState(initialWelcome);
  useEffect(() => {
    const hour = new Date().getHours();
    setGreeting(hour < 6 ? "夜深了" : hour < 12 ? "早上好" : hour < 18 ? "下午好" : "晚上好");
  }, []);
  if (welcome)
    return (
      <Welcome
        logout={logout}
        profile={profile}
        done={() => {
          window.history.replaceState(window.history.state, "", "/account/overview");
          setWelcome(false);
        }}
      />
    );
  const methods = [
    profile.github && "GitHub",
    profile.passkeys > 0 && "通行密钥",
    profile.password && "密码",
  ]
    .filter(Boolean)
    .join("、");
  const loginSummary = profile.github
    ? `你可以用 ${methods}${methods === "GitHub" ? " " : ""}登录。`
    : `你可以用${methods}登录。`;
  return (
    <>
      <div className="ac-hero ac-desktop">
        <div>
          <div className="ac-id">
            <Initial name={profile.name} />
            <bdi className="font-mono">
              {profile.username ? `@${profile.username}` : profile.email}
            </bdi>
            <a href="/account/security">
              <ShieldCheck aria-hidden="true" />
              {profile.mfa ? "双重验证已开启" : "双重验证未开启"}
            </a>
          </div>
          <h1>
            {greeting}，<bdi>{profile.name}</bdi>
          </h1>
          <a href="/account/profile" className="ac-link">
            <UserRoundCog aria-hidden="true" />
            管理个人资料
          </a>
        </div>
        <div className="ac-art" aria-hidden="true" />
      </div>
      <AccountCard profile={profile} />
      <Panel className="ac-list ac-mobile">
        <Row
          icon={<ShieldCheck />}
          tone="success"
          title="登录与安全"
          detail="管理登录方式与双重验证"
          href="/account/security"
        />
        <Row
          icon={<MonitorSmartphone />}
          title="在线设备"
          detail="检查最近登录的设备"
          href="/account/sessions"
        />
        <Row
          icon={<History />}
          tone="neutral"
          title="账户活动"
          detail="核对最近的登录和访问"
          href="/account/activity"
        />
      </Panel>
      <div className="ac-columns ac-overview">
        <div className="ac-stack">
          <AppShortcuts />
          <RecentActivity />
        </div>
        <div className="ac-stack ac-desktop">
          <Panel className="ac-summary">
            <h2>
              <Tile tone="success">
                <ShieldCheck />
              </Tile>
              登录与安全
            </h2>
            <p>
              {profile.changing ? (
                "新邮箱待确认，当前已暂停应用授权。请检查新邮箱。"
              ) : (
                <>
                  {loginSummary}
                  {profile.passkeys
                    ? "建议为另一台常用设备添加通行密钥。"
                    : "添加通行密钥，即可通过设备解锁登录。"}
                </>
              )}
            </p>
            {profile.changing ? (
              <Button nativeButton={false} render={<a href="/account/security" />}>
                <Mail aria-hidden="true" />
                处理邮箱变更
              </Button>
            ) : (
              <Button nativeButton={false} render={<a href="/account/security?edit=passkey" />}>
                <Fingerprint aria-hidden="true" />
                添加通行密钥
              </Button>
            )}
          </Panel>
          <DeviceSummary />
        </div>
      </div>
      <Button variant="link" className="ac-mobile ac-logout" onClick={logout}>
        <LogOut aria-hidden="true" />
        退出登录
      </Button>
    </>
  );
}
