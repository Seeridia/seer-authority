"use client";
import {
  Activity,
  Bell,
  ChevronRight,
  House,
  KeyRound,
  LayoutGrid,
  ListChecks,
  ListFilter,
  LogOut,
  Menu,
  RefreshCw,
  Settings,
  ShieldCheck,
  Terminal,
  UsersRound,
  X,
} from "lucide-react";
import { type ReactNode, useState } from "react";
import { Brand, ThemeToggle } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Notice, when } from "@/components/workspace";
import { CommandSearch } from "./command-search";
import { Details, Task } from "./common";
import { nav, type Section } from "./model";
import { useAdmin } from "./proof";

const groups = [
  ["工作区", ["overview", House], ["clients", LayoutGrid], ["users", UsersRound]],
  ["访问控制", ["policies", ShieldCheck], ["sets", ListFilter], ["tests", ListChecks]],
  ["开发者", ["tokens", KeyRound], ["mcp", Terminal]],
  ["记录与设置", ["audit", Activity], ["settings", Settings]],
] as const;
export function Screen({
  page,
  title,
  children,
}: {
  page: Section;
  title?: string;
  children: ReactNode;
}) {
  const { admin, logout, logoutError, refresh, message } = useAdmin();
  const [session, show] = useState(false);
  const [open, menu] = useState(false);
  const active =
    page === "groups"
      ? "users"
      : page === "setup"
        ? "clients"
        : page === "deliveries"
          ? "audit"
          : page;
  return (
    <div className="sa-shell" data-developer={page === "tokens" || page === "mcp" || undefined}>
      {open && (
        <button
          className="sa-shade"
          type="button"
          onClick={() => menu(false)}
          aria-label="关闭导航"
        />
      )}
      <aside className="sa-rail ws-sidebar" data-open={open}>
        <a href="/admin" className="sa-home">
          <Brand size="compact" />
        </a>
        <nav>
          {groups.map(([label, ...items]) => (
            <div key={label}>
              <small>{label}</small>
              {items.map(([key, Icon]) => (
                <a
                  key={key}
                  aria-current={active === key ? "page" : undefined}
                  href={key === "overview" ? "/admin" : "/admin/" + key}
                >
                  <Icon />
                  {nav[key]}
                </a>
              ))}
            </div>
          ))}
        </nav>
        <footer>
          <button
            className="adm-session"
            type="button"
            onClick={() => {
              menu(false);
              show(true);
            }}
          >
            <b>{admin.name.slice(0, 1)}</b>
            <span>
              {admin.name}
              <small>管理员</small>
            </span>
          </button>
          <button type="button" onClick={logout} aria-label="退出管理端">
            <LogOut />
          </button>
        </footer>
      </aside>
      <div className="sa-main">
        <header className="sa-bar">
          {(page === "tokens" || page === "mcp") && (
            <a href="/admin" className="pat-mobile-brand">
              <Brand />
            </a>
          )}
          <button
            className="sa-burger"
            type="button"
            aria-label="切换导航"
            aria-expanded={open}
            onClick={() => menu(!open)}
          >
            {open ? <X /> : <Menu />}
          </button>
          <a href="/admin">控制台</a>
          <ChevronRight />
          <a href={"/admin/" + active}>{nav[active]}</a>
          {title && title !== nav[active] && (
            <>
              <ChevronRight />
              <strong>{title}</strong>
            </>
          )}
          <span />
          <CommandSearch />
          <button className="sa-network" type="button" onClick={() => show(true)}>
            <ShieldCheck />
            已连接私网
          </button>
          <ThemeToggle />
          <a href="/admin/deliveries" aria-label="操作与通知">
            <Bell />
          </a>
        </header>
        <main className="adm-page" data-section={page}>
          {logoutError && <Notice message={logoutError} danger />}
          {message && <Notice message={message.text} reference={message.reference} />}
          {(page === "users" || page === "groups") && (
            <nav className="sa-tabs">
              <a aria-current={page === "users"} href="/admin/users">
                用户
              </a>
              <a aria-current={page === "groups"} href="/admin/groups">
                权限组
              </a>
            </nav>
          )}
          {(page === "audit" || page === "deliveries") && (
            <nav className="sa-tabs">
              <a href="/admin/audit?action=app.access">访问记录</a>
              <a href="/admin/audit">管理审计</a>
              <a href="/admin/deliveries" aria-current={page === "deliveries"}>
                操作与通知
              </a>
            </nav>
          )}
          {children}
        </main>
      </div>
      <Task
        open={session}
        close={() => show(false)}
        title="管理会话"
        description="管理端仅限私网访问。连续 30 分钟未操作或会话到期后，你需要重新登录管理端。"
      >
        <Details
          items={[
            ["管理员", admin.name],
            ["最近验证", admin.verifiedAt ? when(admin.verifiedAt) : "尚未验证"],
            ["最晚到期", when(admin.expiresAt)],
          ]}
        />
        <div className="adm-between">
          <Button
            variant="outline"
            onClick={() => {
              refresh();
              show(false);
            }}
          >
            <RefreshCw />
            刷新数据
          </Button>
          <Button variant="outline" onClick={logout}>
            退出管理端
          </Button>
        </div>
      </Task>
    </div>
  );
}
