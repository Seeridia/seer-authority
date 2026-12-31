"use client";

import { useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import type { PublicKeyInfo } from "@/components/credentials";
import { Security } from "@/components/security";
import { SignOut } from "@/components/sign-out";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";

import { ApiIssue, api, useRestoreGuard } from "@/components/workspace";
import { AccountActivity } from "./activity";
import { Applications, Consents } from "./applications";
import { Icon, Initial, Task } from "./common";
import { Devices } from "./devices";
import { Overview } from "./overview";
import { ProfileSettings } from "./profile";
import { type Device, type Profile, type Section, sections } from "./sections";
import { SecurityCheck } from "./security-check";
import "./account.css";

export function AccountPortal({
  section,
  welcome,
  profile: initial,
  security,
  edit,
  result,
}: {
  section: Section;
  welcome: boolean;
  profile: Profile;
  security?: { remaining?: number; devices: number; keys: PublicKeyInfo[] };
  edit?: string;
  result?: "linked" | "unlinked";
}) {
  useRestoreGuard();
  const [profile, setProfile] = useState(initial);
  const [menu, setMenu] = useState(false);
  const [logout, setLogout] = useState<boolean | Device>(false);
  const [savingCodes, setSavingCodes] = useState(false);
  useEffect(() => {
    // Enrolling an authenticator retires this session. Do not discard the
    // one-time recovery codes when the user switches to a password manager.
    if (savingCodes) return;
    let pending: AbortController | undefined;
    function checkSession() {
      pending?.abort();
      if (document.visibilityState !== "visible") return;
      const controller = new AbortController();
      pending = controller;
      api<Profile>("me/profile", { signal: controller.signal })
        .then((latest) => {
          if (controller.signal.aborted) return;
          if (
            latest.context !== profile.context ||
            latest.changing !== profile.changing ||
            latest.email !== profile.email ||
            latest.password !== profile.password ||
            latest.mfa !== profile.mfa ||
            latest.passkeys !== profile.passkeys ||
            latest.mail !== profile.mail ||
            JSON.stringify(latest.connections) !== JSON.stringify(profile.connections)
          )
            location.reload();
          else
            setProfile((current) => ({
              ...current,
              verification: latest.verification,
              recentExternal: latest.recentExternal,
              recentGithub: latest.recentGithub,
              recentEmail: latest.recentEmail,
            }));
        })
        .catch((error) => {
          if (
            !controller.signal.aborted &&
            error instanceof ApiIssue &&
            [401, 403].includes(error.status)
          )
            location.reload();
        });
    }
    document.addEventListener("visibilitychange", checkSession);
    return () => {
      pending?.abort();
      document.removeEventListener("visibilitychange", checkSession);
    };
  }, [
    profile.context,
    profile.changing,
    profile.email,
    profile.password,
    profile.mfa,
    profile.passkeys,
    profile.mail,
    profile.connections,
    savingCodes,
  ]);

  const links = (Object.keys(sections) as Section[])
    .filter((key) => key !== "profile")
    .map((key) => (
      <a key={key} href={`/account/${key}`} aria-current={key === section ? "page" : undefined}>
        {sections[key]}
      </a>
    ));
  const logoutButton = (
    <button
      type="button"
      className="ac-link"
      onClick={() => {
        setMenu(false);
        setLogout(true);
      }}
    >
      退出
      <Icon name="exit" />
    </button>
  );
  const admin = profile.admin && (
    <a href="/admin" aria-label="管理控制台" className="ac-link">
      管理控制台
      <Icon name="go" />
    </a>
  );
  return (
    <div className="ac-shell">
      <a className="ac-skip" href="#account-main">
        跳到主要内容
      </a>
      <header className="ac-top">
        <div>
          <a aria-label="SEER Authority 首页" href="/account/overview">
            <Brand size="compact" />
          </a>
          <nav aria-label="个人中心">{links}</nav>
          {admin}
          <a href="/account/profile" aria-label="个人资料">
            <Initial name={profile.name} avatar={profile.avatar} />
          </a>
          {logoutButton}
          <button
            type="button"
            aria-label="打开导航"
            aria-expanded={menu}
            onClick={() => setMenu(true)}
          >
            <Icon name="menu" />
          </button>
        </div>
      </header>
      {menu && (
        <Task title="个人中心" close={() => setMenu(false)}>
          <nav className="ac-menu">
            {links}
            <a href="/account/profile">个人资料</a>
            {admin}
            {logoutButton}
          </nav>
        </Task>
      )}
      <main id="account-main" className="ac-content">
        {section === "overview" && <Overview profile={profile} welcome={welcome} />}
        {section === "profile" && <ProfileSettings profile={profile} update={setProfile} />}
        {section === "security" &&
          security &&
          (edit === "check" ? (
            <SecurityCheck profile={profile} remaining={security.remaining} />
          ) : (
            <Security
              profile={profile}
              {...security}
              edit={edit}
              result={result}
              onCodes={setSavingCodes}
            />
          ))}
        {section === "sessions" && <Devices profile={profile} logout={setLogout} />}
        {section === "apps" && <Applications profile={profile} />}
        {section === "consents" && <Consents />}
        {section === "activity" && <AccountActivity connections={profile.connections} />}
      </main>
      {logout && (
        <Task
          icon="exit-dialog"
          title="退出这台设备？"
          description="本机将退出 SEER 并结束对关联应用的访问。应用内可能仍保持登录。其他设备不受影响。"
          close={() => setLogout(false)}
        >
          {typeof logout === "object" && (
            <dl className="ac-properties">
              <div>
                <dt>{logout.label}</dt>
                <dd>{logout.apps.map((app) => app.name).join("、") || "无关联应用"}</dd>
              </div>
            </dl>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" onClick={() => setLogout(false)}>
              取消
            </Button>
            <SignOut />
          </DialogFooter>
        </Task>
      )}
    </div>
  );
}
