"use client";

import { ChevronsUpDown, LogOut, type LucideIcon, Menu, Plus, UserRound } from "lucide-react";
import { type MouseEventHandler, type ReactNode, useEffect, useState } from "react";
import { Brand } from "@/components/brand";
import { Sheet, SheetContent, SheetTitle, SheetTrigger } from "@/components/ui/sheet";

export type NavItem = {
  label: string;
  icon: LucideIcon;
  href: string;
  onClick?: MouseEventHandler<HTMLAnchorElement>;
  shortcut?: string;
};
export type NavGroup = { name: string; links: NavItem[] };

type Props = {
  area: "account" | "admin";
  groups: NavGroup[];
  current: string;
  title: ReactNode;
  actions: ReactNode;
  member: { name: string; detail: string; avatar: ReactNode; open: () => void };
  logout: () => void;
  extras?: ReactNode;
  children: ReactNode;
  developer?: boolean;
};

export function WorkspaceShell({
  area,
  groups,
  current,
  title,
  actions,
  member,
  logout,
  extras,
  children,
  developer,
}: Props) {
  const admin = area === "admin";
  const home = admin ? "/admin" : "/account/overview";
  const label = admin ? "控制台导航" : "个人中心";
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const desktop = matchMedia("(width > 940px)");
    function closeOnDesktop() {
      if (desktop.matches) setOpen(false);
    }
    desktop.addEventListener("change", closeOnDesktop);
    return () => desktop.removeEventListener("change", closeOnDesktop);
  }, [open]);

  function navigation(drawer: boolean) {
    return (
      <>
        <a className="ws-logo" href={home}>
          <Brand size={drawer ? "mark" : "compact"} />
          {drawer && <span>{admin ? "管理控制台" : "个人中心"}</span>}
        </a>
        <nav aria-label={label}>
          {groups.map(({ name, links }) => (
            <div className="ws-group" key={name}>
              <p>{name}</p>
              {links.map(({ href, icon: Icon, label, onClick }) => (
                <a
                  key={href}
                  href={href}
                  aria-current={current === href ? "page" : undefined}
                  onClick={(event) => {
                    onClick?.(event);
                    if (drawer) setOpen(false);
                  }}
                >
                  <Icon aria-hidden />
                  {label}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <footer className="ws-foot">
          {extras}
          <div className="ws-identity">
            <button
              className={admin ? "ws-member adm-session" : "ws-member"}
              type="button"
              onClick={() => {
                setOpen(false);
                member.open();
              }}
            >
              {member.avatar}
              <span className="ws-member-info">
                <strong>
                  <bdi>{member.name}</bdi>
                </strong>
                <span>
                  <bdi>{member.detail}</bdi>
                </span>
              </span>
              <ChevronsUpDown aria-hidden />
            </button>
            <button
              type="button"
              className="ws-logout"
              aria-label={admin ? "退出管理端" : "退出"}
              title={admin ? "退出管理端" : "退出"}
              onClick={() => {
                setOpen(false);
                logout();
              }}
            >
              <LogOut aria-hidden />
            </button>
          </div>
        </footer>
      </>
    );
  }
  const drawer = (
    <Sheet open={open} onOpenChange={setOpen}>
      <SheetTrigger
        className={admin ? "ws-round ws-burger" : "ws-floating"}
        aria-label={admin ? "切换导航" : "打开导航"}
      >
        {admin ? <Menu aria-hidden /> : <UserRound aria-hidden />}
      </SheetTrigger>
      <SheetContent side="left" className="ws-drawer">
        <SheetTitle className="sr-only">{label}</SheetTitle>
        {navigation(true)}
      </SheetContent>
    </Sheet>
  );
  return (
    <div
      className={admin ? "workspace sa-shell" : "workspace ac-shell"}
      data-developer={developer || undefined}
    >
      <a href="#ws-content" className="ws-skip">
        跳到主要内容
      </a>
      <aside className={admin ? "ws-sidebar sa-rail" : "ws-sidebar"}>{navigation(false)}</aside>
      <div className={admin ? "ws-frame sa-main" : "ws-frame"}>
        <header className="ws-header">
          {admin && drawer}
          <div className="ws-title">{title}</div>
          <div className="ws-tools">{actions}</div>
        </header>
        <main id="ws-content" tabIndex={-1}>
          {children}
        </main>
      </div>
      <div className="ws-mobile">
        <nav aria-label={admin ? "管理快捷导航" : "个人快捷导航"} className="ws-bottom">
          {groups
            .flatMap(({ links }) => links)
            .filter((item) => item.shortcut)
            .map(({ label, href, icon: Icon, shortcut, onClick }) => (
              <a
                key={href}
                href={href}
                onClick={onClick}
                aria-label={label}
                aria-current={current === href ? "page" : undefined}
              >
                <Icon aria-hidden />
                {current === href && <span>{shortcut}</span>}
              </a>
            ))}
        </nav>
        {admin ? (
          <a href="/admin/setup?new=1" aria-label="登记新应用" className="ws-floating">
            <Plus aria-hidden />
          </a>
        ) : (
          drawer
        )}
      </div>
    </div>
  );
}
