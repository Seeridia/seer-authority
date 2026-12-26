"use client";

import {
  Bell,
  ContactRound,
  House,
  LayoutGrid,
  ListChecks,
  LogOut,
  RefreshCw,
  ScrollText,
  ShieldCheck,
  UsersRound,
} from "lucide-react";
import { type ReactNode, useState, useSyncExternalStore } from "react";
import { Button } from "@/components/ui/button";
import { Notice, WorkspaceShell, when } from "@/components/workspace";
import { AvatarName, Details, Task } from "./common";
import { clock, nav, type Section } from "./model";
import { useAdmin } from "./proof";

const icons = {
  overview: House,
  users: UsersRound,
  groups: ContactRound,
  clients: LayoutGrid,
  audit: ScrollText,
  deliveries: ListChecks,
};

const narrow = "(max-width: 899px)";
function subscribe(resize: () => void) {
  const media = window.matchMedia(narrow);
  media.addEventListener("change", resize);
  return () => media.removeEventListener("change", resize);
}
export function Screen({
  page,
  title,
  tools,
  children,
}: {
  page: Section;
  title?: string;
  tools?: ReactNode;
  children: ReactNode;
}) {
  const { admin, logout, logoutError, refresh, message } = useAdmin();
  const [session, showSession] = useState(false);
  const verified = admin.verifiedAt ? `${clock(admin.verifiedAt)} 已验证` : "需要重新验证";
  const records = page === "audit" || page === "deliveries";
  const mobileRecords =
    useSyncExternalStore(
      subscribe,
      () => window.matchMedia(narrow).matches,
      () => false,
    ) && records;
  const items = (Object.keys(nav) as Section[]).map((key) => ({
    label: nav[key],
    href: key === "overview" ? "/admin" : `/admin/${key}`,
    icon: mobileRecords && key === "audit" ? ListChecks : icons[key],
    group: key === "audit" || key === "deliveries" ? "监督与记录" : "控制台",
    active: mobileRecords ? key === "audit" : page === key,
    mobile: key === "audit" ? "记录" : key === "deliveries" ? undefined : nav[key],
  }));
  return (
    <WorkspaceShell
      kind="admin"
      title={mobileRecords ? "记录" : (title ?? nav[page])}
      items={items}
      user={{ name: admin.name, detail: "平台管理员", href: "/account/overview" }}
      onLogout={logout}
      footer={
        <button type="button" className="adm-session" onClick={() => showSession(true)}>
          <strong>
            <ShieldCheck />
            管理身份已验证
          </strong>
          <span>内网连接 · {verified}</span>
        </button>
      }
      actions={
        <>
          <Button
            className={tools ? "adm-wide" : undefined}
            variant="ghost"
            size="icon"
            nativeButton={false}
            render={<a href="/admin/deliveries" />}
            aria-label="查看操作与通知"
          >
            <Bell />
          </Button>
          {tools && <div className="adm-narrow adm-tools">{tools}</div>}
        </>
      }
    >
      <div className="adm-page" data-section={page}>
        {logoutError && <Notice danger message={logoutError} />}
        {message && <Notice message={message.text} reference={message.reference} />}
        {page === "overview" && (
          <div className="adm-narrow adm-between adm-overview-user">
            <AvatarName
              name={admin.name}
              title={`${admin.name} · 平台管理员`}
              subtitle={`私有网络 · ${verified}`}
              tone="warning"
            />
            <button type="button" className="adm-link" onClick={() => showSession(true)}>
              会话详情
            </button>
          </div>
        )}
        {records && (
          <nav className="adm-narrow adm-records" aria-label="记录">
            <a href="/admin/audit" aria-current={page === "audit" ? "page" : undefined}>
              审计日志
            </a>
            <a href="/admin/deliveries" aria-current={page === "deliveries" ? "page" : undefined}>
              操作与通知
            </a>
          </nav>
        )}
        {children}
        {page === "overview" && (
          <Button className="adm-narrow adm-exit" variant="ghost" onClick={logout}>
            <LogOut data-icon="inline-start" />
            退出管理端
          </Button>
        )}
      </div>
      <Task
        open={session}
        close={() => showSession(false)}
        title="管理会话"
        description="管理权限仅在私有网络中有效。连续 30 分钟未操作会结束管理会话。"
      >
        <Details
          items={[
            ["管理员", admin.name],
            ["最近验证", admin.verifiedAt ? when(admin.verifiedAt) : "未记录"],
            ["最晚到期", when(admin.expiresAt)],
          ]}
        />
        <div className="adm-between">
          <Button
            variant="outline"
            onClick={() => {
              refresh();
              showSession(false);
            }}
          >
            <RefreshCw data-icon="inline-start" />
            刷新数据
          </Button>
          <Button variant="destructive" onClick={logout}>
            退出管理端
          </Button>
        </div>
        {logoutError && <Notice danger message={logoutError} />}
      </Task>
    </WorkspaceShell>
  );
}
