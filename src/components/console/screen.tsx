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
  Plus,
  RefreshCw,
  Settings,
  ShieldCheck,
  Terminal,
  UsersRound,
  X,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Brand, ThemeToggle } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Notice, when } from "@/components/workspace";
import { type NavGroup, WorkspaceShell } from "@/components/workspace-shell";
import { CommandSearch } from "./command-search";
import { Details, Task } from "./common";
import { nav, type Section } from "./model";
import { useAdmin } from "./proof";

const sections = [
  ["工作区", ["overview", House], ["clients", LayoutGrid], ["users", UsersRound]],
  ["访问控制", ["policies", ShieldCheck], ["sets", ListFilter], ["tests", ListChecks]],
  ["开发者", ["tokens", KeyRound], ["mcp", Terminal]],
  ["系统", ["audit", Activity], ["settings", Settings]],
] as const;
function href(key: Section) {
  return key === "overview" ? "/admin" : `/admin/${key}`;
}
const shortcuts: Partial<Record<Section, string>> = {
  overview: "概览",
  clients: "应用",
  users: "用户",
  tests: "检查",
};
const groups: NavGroup[] = sections.map(([name, ...items]) => ({
  name,
  links: items.map(([key, icon]) => ({
    label: nav[key],
    icon,
    href: href(key),
    shortcut: shortcuts[key],
  })),
}));

function ActionResult({ message }: { message: { text: string; reference?: string } }) {
  const { clearMessage } = useAdmin();
  const [pinned, pin] = useState(true);
  useEffect(() => {
    const timer = window.setTimeout(() => pin(false), 6500);
    return () => window.clearTimeout(timer);
  }, []);
  return (
    <div className="sa-feedback" data-pinned={pinned}>
      <Notice message={message.text} reference={message.reference} />
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        aria-label="关闭操作提示"
        onClick={clearMessage}
      >
        <X aria-hidden />
      </Button>
    </div>
  );
}

export function DirectoryTabs({ page }: { page: "users" | "groups" }) {
  return (
    <nav aria-label="用户与群组" className="sa-tabs">
      <a aria-current={page === "users"} href="/admin/users">
        用户
      </a>
      <a aria-current={page === "groups"} href="/admin/groups">
        权限组
      </a>
    </nav>
  );
}

export function Screen({
  page,
  title,
  summary,
  actions,
  children,
}: {
  page: Section;
  title?: ReactNode;
  actions?: ReactNode;
  summary?: ReactNode;
  children: ReactNode;
}) {
  const { admin, logout, logoutError, refresh, message } = useAdmin();
  const [session, show] = useState(false);
  const showAccess = useSearchParams().get("action") === "app.access";
  const active =
    page === "groups"
      ? "users"
      : page === "setup"
        ? "clients"
        : page === "deliveries"
          ? "audit"
          : page;
  const developer = page === "tokens" || page === "mcp";
  const parent = active !== page || title !== nav[page];
  const breadcrumb = (
    <nav aria-label="当前位置" className="sa-path">
      <a href="/admin">控制台</a>
      {parent && (
        <>
          <ChevronRight aria-hidden />
          <a href={href(active)}>{nav[active]}</a>
        </>
      )}
    </nav>
  );
  const overview = page === "overview";
  return (
    <WorkspaceShell
      area="admin"
      groups={groups}
      current={href(active)}
      developer={developer}
      title={
        overview ? (
          <>
            <h1>概览</h1>
            {summary}
          </>
        ) : (
          <div className="sa-page-heading">
            {breadcrumb}
            {(!title || developer) && (
              <a href="/admin" className="sa-compact-brand" aria-label="管理概览">
                <Brand size="compact" />
              </a>
            )}
            {title && <h1>{title}</h1>}
            {summary}
          </div>
        )
      }
      actions={
        <>
          <CommandSearch />
          <a
            href="/admin/deliveries"
            className="ws-round"
            aria-label="操作与通知"
            title="操作与通知"
          >
            <Bell aria-hidden />
          </a>
          {actions}
          {overview && (
            <a className="sa-primary sa-add" href="/admin/setup?new=1">
              <Plus aria-hidden />
              添加应用
            </a>
          )}
        </>
      }
      member={{
        name: admin.name,
        avatar: <b aria-hidden>{Array.from(admin.name)[0]}</b>,
        detail: "管理员",
        open: () => show(true),
      }}
      logout={logout}
      extras={
        <button type="button" className="sa-network" onClick={() => show(true)}>
          <ShieldCheck aria-hidden />
          私网已连接
        </button>
      }
    >
      <div className="adm-page" data-section={page}>
        {logoutError && <Notice message={logoutError} danger />}
        {message && <ActionResult message={message} />}
        {(page === "audit" || page === "deliveries") && (
          <nav aria-label="活动记录" className="sa-tabs">
            <a href="/admin/audit?action=app.access" aria-current={page === "audit" && showAccess}>
              访问记录
            </a>
            <a href="/admin/audit" aria-current={page === "audit" && !showAccess}>
              管理审计
            </a>
            <a href="/admin/deliveries" aria-current={page === "deliveries"}>
              操作与通知
            </a>
          </nav>
        )}
        {children}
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
          <ThemeToggle />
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
    </WorkspaceShell>
  );
}
