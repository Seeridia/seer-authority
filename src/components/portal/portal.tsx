"use client";

import {
  ArrowUpRight,
  History,
  House,
  LayoutGrid,
  MonitorSmartphone,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
} from "lucide-react";
import { useEffect, useState } from "react";
import type { PublicKeyInfo } from "@/components/credentials";
import { Security } from "@/components/security";
import { SignOut } from "@/components/sign-out";
import { Button } from "@/components/ui/button";
import { ApiIssue, api, useRestoreGuard, WorkspaceShell } from "@/components/workspace";
import { AccountActivity } from "./activity";
import { Applications } from "./applications";
import { Task } from "./common";
import { Devices } from "./devices";
import { Overview } from "./overview";
import { ProfileSettings } from "./profile";
import { type Profile, type Section, sections } from "./sections";
import "./account.css";

const icons = {
  overview: House,
  profile: UserRound,
  security: ShieldCheck,
  sessions: MonitorSmartphone,
  apps: LayoutGrid,
  activity: History,
};
const mobile: Partial<Record<Section, string>> = {
  overview: "概览",
  security: "安全",
  sessions: "设备",
  apps: "应用",
};

export function AccountPortal({
  section,
  welcome,
  profile: initial,
  security,
  consents,
  edit,
}: {
  section: Section;
  welcome: boolean;
  profile: Profile;
  security?: { devices: number; keys: PublicKeyInfo[] };
  consents: boolean;
  edit?: string;
}) {
  useRestoreGuard();
  const [profile, setProfile] = useState(initial);
  const [filters, setFilters] = useState(false);
  const [logout, setLogout] = useState(false);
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
            latest.password !== profile.password ||
            latest.mfa !== profile.mfa ||
            latest.passkeys !== profile.passkeys ||
            latest.github !== profile.github
          )
            location.reload();
          else setProfile((current) => ({ ...current, recentGithub: latest.recentGithub }));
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
    profile.password,
    profile.mfa,
    profile.passkeys,
    profile.github,
    savingCodes,
  ]);

  const items = (Object.keys(sections) as Section[]).map((key) => ({
    label: sections[key],
    href: `/account/${key}`,
    icon: icons[key],
    active: section === key,
    group: key === "apps" || key === "activity" ? "访问记录" : "个人中心",
    mobile: mobile[key],
  }));

  return (
    <WorkspaceShell
      kind="account"
      title={sections[section]}
      items={items}
      user={{
        name: profile.name,
        detail: profile.username ? `@${profile.username}` : profile.email,
        href: "/account/profile",
      }}
      onLogout={() => setLogout(true)}
      actions={
        (profile.admin || section === "activity") && (
          <>
            {profile.admin && (
              <Button
                nativeButton={false}
                render={<a href="/admin" />}
                variant="ghost"
                size="sm"
                aria-label="管理控制台"
              >
                <span className="ac-desktop">管理控制台</span>
                <ArrowUpRight aria-hidden="true" />
              </Button>
            )}
            {section === "activity" && (
              <Button
                size="icon"
                variant="ghost"
                aria-label="筛选账户活动"
                onClick={() => setFilters(true)}
              >
                <SlidersHorizontal aria-hidden="true" />
              </Button>
            )}
          </>
        )
      }
    >
      <div className="ac-content">
        {section === "overview" && (
          <Overview profile={profile} welcome={welcome} logout={() => setLogout(true)} />
        )}
        {section === "profile" && <ProfileSettings profile={profile} update={setProfile} />}
        {section === "security" && security && (
          <Security profile={profile} {...security} edit={edit} onCodes={setSavingCodes} />
        )}
        {section === "sessions" && <Devices profile={profile} logout={() => setLogout(true)} />}
        {section === "apps" && <Applications consents={consents} changing={profile.changing} />}
        {section === "activity" && <AccountActivity filters={filters} setFilters={setFilters} />}
      </div>
      {logout && (
        <Task
          title="退出登录？"
          description="退出后，当前设备需要重新登录。其他应用可能仍保留自己的会话。"
          close={() => setLogout(false)}
        >
          <SignOut />
        </Task>
      )}
    </WorkspaceShell>
  );
}
