"use client";

import {
  ArrowLeft,
  ChevronRight,
  CircleHelp,
  LogOut,
  type LucideIcon,
  Network,
  ShieldCheck,
} from "lucide-react";
import type { ReactNode } from "react";
import { Brand, ThemeToggle } from "@/components/brand";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Separator } from "@/components/ui/separator";
import { cn } from "@/lib/utils";

export type WorkspaceItem = {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  mobile?: string;
  group: string;
};

type Props = {
  children: ReactNode;
  kind: "account" | "admin";
  title: string;
  items: WorkspaceItem[];
  user: { name: string; detail: string; href?: string };
  onLogout: () => void;
  footer?: ReactNode;
  actions?: ReactNode;
};

function AccountHelp() {
  return (
    <Dialog>
      <DialogTrigger render={<Button size="icon" variant="ghost" aria-label="个人中心帮助" />}>
        <CircleHelp aria-hidden="true" strokeWidth={1.7} />
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>账户帮助</DialogTitle>
          <DialogDescription>选择要处理的事项。</DialogDescription>
        </DialogHeader>
        <nav className="ws-help">
          <a href="/account/security">
            添加登录方式或设置双重验证 <ChevronRight />
          </a>
          <a href="/account/sessions">
            检查设备并退出陌生会话 <ChevronRight />
          </a>
          <a href="/account/consents">
            查看或撤回应用授权 <ChevronRight />
          </a>
          <a href="/recover">
            无法使用验证器 <ChevronRight />
          </a>
        </nav>
      </DialogContent>
    </Dialog>
  );
}

export function WorkspaceShell({
  kind,
  title,
  items,
  user,
  onLogout,
  footer,
  actions,
  children,
}: Props) {
  const admin = kind === "admin";
  const label = admin ? "管理控制台" : "个人中心";
  const home = items[0]?.href ?? (admin ? "/admin" : "/account");
  const selected = items.find((i) => i.active);
  const secondary = selected && !selected.mobile;
  const bottom = items.filter((i) => i.mobile);
  const groups = Array.from(new Set(items.map((i) => i.group)));
  const identity = (
    <>
      <Avatar className="ws-avatar">
        <AvatarFallback>{[...user.name.trim()][0]?.toUpperCase() || "S"}</AvatarFallback>
      </Avatar>
      <span className="ws-member-info">
        <strong>{user.name}</strong>
        <span>{user.detail}</span>
      </span>
      {user.href && <ChevronRight aria-hidden="true" size={16} />}
    </>
  );
  return (
    <div className={cn("workspace", admin ? "workspace-admin" : "workspace-account")}>
      <a href="#ws-content" className="ws-skip">
        跳到主要内容
      </a>
      <aside className="ws-sidebar">
        <a className="ws-logo" href={home} aria-label={`SEER Authority ${label}`}>
          <Brand size="compact" />
        </a>
        <nav aria-label={label}>
          {groups.map((group) => (
            <div className="ws-group" key={group}>
              <p>{group}</p>
              {items
                .filter((i) => i.group === group)
                .map(({ icon: Icon, ...item }) => (
                  <a
                    key={item.href}
                    href={item.href}
                    aria-current={item.active ? "page" : undefined}
                  >
                    <Icon aria-hidden="true" strokeWidth={1.7} size={18} />
                    {item.label}
                  </a>
                ))}
            </div>
          ))}
        </nav>
        <div className="ws-foot">
          <Separator />
          {footer}
          {user.href ? (
            <a className="ws-member" href={user.href}>
              {identity}
            </a>
          ) : (
            <div className="ws-member">{identity}</div>
          )}
          <Button className="ws-logout" variant="ghost" onClick={onLogout}>
            <LogOut data-icon="inline-start" aria-hidden="true" strokeWidth={1.7} />
            {admin ? "退出管理端" : "退出登录"}
          </Button>
        </div>
      </aside>
      <div className="ws-frame">
        <header className="ws-header">
          <nav className="ws-breadcrumb" aria-label="当前位置">
            <a href={home}>{label}</a>
            <ChevronRight size={15} aria-hidden="true" />
            <span aria-current="page">{title}</span>
          </nav>
          <a className="ws-mobile-title" href={home} aria-label={`返回${label}`}>
            {secondary ? <ArrowLeft aria-hidden="true" size={20} /> : <Brand size="mark" />}
            <span>
              {selected === items[0] ? (
                admin ? (
                  <>
                    <span className="ws-title-prefix">管理</span>控制台
                  </>
                ) : (
                  label
                )
              ) : (
                title
              )}
            </span>
            {admin && <ShieldCheck aria-hidden="true" size={17} strokeWidth={1.6} />}
          </a>
          <div className="workspace-actions">
            {admin && (
              <span className="ws-private">
                <Network size={16} aria-hidden="true" />
                私有网络
              </span>
            )}
            <ThemeToggle />
            {actions || (!admin && <AccountHelp />)}
          </div>
        </header>
        <main className="workspace-main" id="ws-content">
          {/* Page-specific content and overlays. */}
          {children}
        </main>
      </div>
      <nav className="ws-bottom" aria-label={`${label}导航`}>
        {bottom.map(({ icon: Icon, ...item }) => (
          <a
            href={item.href}
            key={item.href}
            aria-current={item.active ? "page" : undefined}
            data-parent={(secondary && item.href === home) || undefined}
          >
            <span>
              <Icon aria-hidden="true" size={19} strokeWidth={1.8} />
            </span>
            {item.mobile}
          </a>
        ))}
      </nav>
    </div>
  );
}
