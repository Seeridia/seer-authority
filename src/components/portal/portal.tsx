"use client";

import {
  ArrowLeft,
  Bell,
  CircleHelp,
  History,
  House,
  LayoutGrid,
  MonitorSmartphone,
  PanelsTopLeft,
  ShieldCheck,
  SlidersHorizontal,
  UserRound,
  UserRoundCheck,
} from "lucide-react";
import { usePathname } from "next/navigation";
import { type MouseEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PublicKeyInfo } from "@/components/credentials";
import { Security } from "@/components/security";
import { SignOut } from "@/components/sign-out";
import { buttonVariants } from "@/components/ui/button";
import { useAppearance } from "@/components/use-appearance";
import { ApiIssue, api, useRestoreGuard } from "@/components/workspace";
import { type NavGroup, WorkspaceShell } from "@/components/workspace-shell";
import { AccountActivity } from "./activity";
import { Appearance, modes } from "./appearance";
import { Applications, Consents } from "./applications";
import { Icon, Initial, Row, Task } from "./common";
import { Devices } from "./devices";
import { Overview } from "./overview";
import { ProfileSettings } from "./profile";
import { type Device, type Profile, type Section, sections } from "./sections";
import { SecurityCheck } from "./security-check";
import "./account.css";

export function AccountPortal({
  section: initialSection,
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
  const pathname = usePathname();
  const section =
    initialSection === "apps" && pathname === "/account/consents" ? "consents" : initialSection;
  const [profile, setProfile] = useState(initial);
  const preference = useAppearance();
  const [dialog, present] = useState<
    "member" | "appearance" | "help" | "logout" | "switch" | Device
  >();
  const [leaving, leave] = useState<"/" | "/sign-in" | "refresh">();
  const [editingProfile, setEditingProfile] = useState(false);
  // Unmount the old account and its unsaved-work guard before navigating.
  useEffect(() => {
    if (leaving === "refresh") location.reload();
    else if (leaving) location.replace(leaving);
  }, [leaving]);
  const close = () => present(undefined);
  const [savingCodes, setSavingCodes] = useState(false);
  const manageLink = useRef<HTMLAnchorElement>(null);
  const returnToManage = useRef(false);
  useLayoutEffect(() => {
    if (section !== "apps" || !returnToManage.current) return;
    returnToManage.current = false;
    if (document.activeElement === document.body)
      manageLink.current?.focus({ preventScroll: true });
  }, [section]);

  useEffect(() => {
    // Enrolling an authenticator retires this session. Do not discard the
    // one-time recovery codes when the user switches to a password manager.
    if (savingCodes || leaving) return;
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
            leave("refresh");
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
            leave("refresh");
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
    leaving,
  ]);

  if (leaving)
    return (
      <main className="grid min-h-dvh place-items-center">
        <p role="status">
          {leaving === "refresh" ? "登录状态已变化，正在重新加载…" : "已退出，正在跳转…"}
        </p>
      </main>
    );

  function navigateApps(event: MouseEvent<HTMLAnchorElement>) {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey)
      return;
    if (section === "apps") {
      // If the browser rejects the history write, follow the ordinary link.
      try {
        history.pushState({ fromPortalApps: true }, "", "/account/consents");
      } catch (error) {
        if (error instanceof DOMException) return;
        throw error;
      }
      event.preventDefault();
      returnToManage.current = event.currentTarget === manageLink.current;
      window.scrollTo(0, 0);
    } else if (history.state?.fromPortalApps && history.length > 1) {
      event.preventDefault();
      history.back();
    }
  }

  const groups: NavGroup[] = [
    {
      name: "个人中心",
      links: [
        { label: sections.overview, href: "/account/overview", icon: House, shortcut: "首页" },
        {
          label: sections.apps,
          href: "/account/apps",
          icon: LayoutGrid,
          shortcut: "应用",
          onClick: section === "consents" ? navigateApps : undefined,
        },
        { label: sections.profile, href: "/account/profile", icon: UserRound },
      ],
    },
    {
      name: "账户安全",
      links: [
        {
          label: sections.security,
          href: "/account/security",
          icon: ShieldCheck,
          shortcut: "安全",
        },
        { label: sections.sessions, href: "/account/sessions", icon: MonitorSmartphone },
        {
          label: sections.consents,
          href: "/account/consents",
          icon: UserRoundCheck,
          onClick: section === "apps" ? navigateApps : undefined,
        },
        { label: sections.activity, href: "/account/activity", icon: History, shortcut: "活动" },
      ],
    },
  ];
  const checking = section === "security" && edit === "check";
  const detail = profile.username ? "@" + profile.username : profile.email;
  const appearance = (
    <Row
      icon={<Icon name="moon" />}
      title="外观"
      detail={
        preference.mode
          ? modes[preference.mode][0] + (preference.localOnly ? " · 仅此页生效" : "")
          : "正在读取…"
      }
      disabled={!preference.mode}
      onClick={() => present("appearance")}
    />
  );
  const logout = () => present("logout");
  return (
    <WorkspaceShell
      area="account"
      groups={groups}
      current={"/account/" + section}
      title={
        <h1>{section === "overview" ? "个人中心" : checking ? "安全检查" : sections[section]}</h1>
      }
      member={{
        name: profile.name,
        detail,
        avatar: <Initial name={profile.name} avatar={profile.avatar} />,
        open: () => present("member"),
      }}
      logout={logout}
      extras={
        <>
          <button type="button" onClick={() => present("appearance")}>
            <SlidersHorizontal aria-hidden />
            外观
          </button>
          {profile.admin && (
            <a href="/admin">
              <PanelsTopLeft aria-hidden />
              管理控制台
            </a>
          )}
        </>
      }
      actions={
        <>
          {section === "apps" && (
            <a ref={manageLink} className="ac-link" href="/account/consents" onClick={navigateApps}>
              管理资料授权
              <Icon name="arrow" />
            </a>
          )}
          {section === "consents" && (
            <a className="ac-link" href="/account/apps" onClick={navigateApps}>
              <ArrowLeft size={16} aria-hidden />
              返回我的应用
            </a>
          )}
          {section === "security" &&
            (checking ? (
              <a className="ac-link" aria-label="返回登录与安全" href="/account/security">
                <ArrowLeft aria-hidden />
                登录与安全
              </a>
            ) : (
              <a
                className={buttonVariants({ variant: "outline" })}
                href="/account/security?edit=check"
              >
                安全检查
              </a>
            ))}
          <button
            className="ws-round"
            type="button"
            aria-label="账户帮助"
            title="账户帮助"
            onClick={() => present("help")}
          >
            <CircleHelp aria-hidden />
          </button>
          <a
            className="ws-round"
            href="/account/activity"
            aria-label="查看账户活动"
            title="查看账户活动"
          >
            <Bell aria-hidden />
          </a>
        </>
      }
    >
      <div className="ac-content" data-section={section}>
        {section === "overview" && (
          <Overview profile={profile} welcome={welcome} switchAccount={() => present("switch")} />
        )}
        {section === "profile" && (
          <ProfileSettings
            profile={profile}
            appearance={appearance}
            changed={setEditingProfile}
            sessionChanged={() => leave("refresh")}
            update={(result) => setProfile((current) => ({ ...current, ...result }))}
          />
        )}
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
        {section === "sessions" && <Devices profile={profile} logout={present} />}
        {section === "apps" && <Applications profile={profile} />}
        {section === "consents" && <Consents />}
        {section === "activity" && <AccountActivity connections={profile.connections} />}
      </div>
      {dialog === "appearance" && <Appearance preference={preference} close={close} />}
      {dialog === "member" && (
        <Task title={<bdi>{profile.name}</bdi>} description={<bdi>{detail}</bdi>} close={close}>
          <div className="ac-rows">
            <Row icon={<UserRound size={18} />} title="个人资料" href="/account/profile" />
            <Row icon={<Icon name="shield" />} title="登录与安全" href="/account/security" />
            {appearance}
            <Row icon={<Icon name="exit" />} title="退出登录" onClick={logout} />
          </div>
        </Task>
      )}
      {dialog === "help" && (
        <Task title="账户帮助" close={close}>
          <div className="ac-rows">
            <Row
              title="无法打开应用"
              icon={<LayoutGrid size={18} />}
              detail="核对私网和验证要求。找不到应用时，请联系应用管理员。"
              href="/account/apps"
            />
            <Row
              title="发现陌生登录"
              icon={<MonitorSmartphone size={18} />}
              detail="核对设备与登录时间，退出不认识的会话。"
              href="/account/sessions"
            />
            <Row
              title="管理共享资料"
              icon={<UserRoundCheck size={18} />}
              detail="查看应用可以读取哪些资料，或撤回授权。"
              href="/account/consents"
            />
            <Row
              title="检查备用登录方式"
              icon={<ShieldCheck size={18} />}
              detail="添加可用的登录方式，防止失去账户访问权限。"
              href="/account/security?edit=check"
            />
          </div>
        </Task>
      )}
      {(dialog === "logout" || dialog === "switch" || typeof dialog === "object") && (
        <SignOut
          target={dialog}
          context={profile.context}
          editing={editingProfile}
          close={close}
          finish={leave}
        />
      )}
    </WorkspaceShell>
  );
}
