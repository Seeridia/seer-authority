"use client";

import { Menu } from "@base-ui/react/menu";
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  LogOut,
  type LucideIcon,
  Network,
  ShieldCheck,
} from "lucide-react";
import { createContext, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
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
          <DialogTitle>个人中心帮助</DialogTitle>
          <DialogDescription>发现陌生登录时，请先检查已登录的设备。</DialogDescription>
        </DialogHeader>
        <nav className="ws-help">
          <a href="/account/security">
            添加登录方式或设置双重验证 <ChevronRight />
          </a>
          <a href="/account/sessions">
            查看登录设备并退出陌生设备 <ChevronRight />
          </a>
          <a href="/account/consents">
            查看或撤回资料授权 <ChevronRight />
          </a>
          <a href="/recover">
            用恢复码重新绑定验证器 <ChevronRight />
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

// Preview only changes the presentation of a resolved boundary. The resource,
// filters, forms and their original children stay mounted while switching views.
export const PreviewContext = createContext<boolean | null>(null);
const motions = ["Shimmer", "Pulse", "Wave", "Still"] as const;
type Motion = (typeof motions)[number];

function previewUrl(original: boolean) {
  const url = new URL(location.href);
  const query = url.searchParams;
  query.delete("silhouette");
  query.set("skelecho", "");
  // The policy editor owns ?view=default.
  if (query.get("view") === "original") query.delete("view");
  query.delete("skelecho-view");
  if (original) query.set(query.has("view") ? "skelecho-view" : "view", "original");
  return url.pathname + url.search.replace(/([?&])skelecho=(?=&|$)/, "$1skelecho") + url.hash;
}

export function WorkspacePreview({ children }: { children: ReactNode }) {
  const [pinned, pin] = useState<boolean | null>(null);
  const [motion, animate] = useState<Motion>("Shimmer");
  const currentOption = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    function read() {
      const query = new URLSearchParams(location.search);
      if (!query.has("skelecho") && !query.has("silhouette")) return pin(null);
      const original =
        query.get("view") === "original" ||
        query.get("skelecho-view") === "original" ||
        (!query.has("skelecho") && query.get("silhouette") === "0");
      if (query.has("silhouette")) history.replaceState(history.state, "", previewUrl(original));
      pin(!original);
      try {
        const saved = localStorage.getItem("seer.skelecho.motion");
        animate(motions.find((item) => item === saved) ?? "Shimmer");
      } catch {
        /* Storage can be blocked. */
      }
    }
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  function select(next: boolean) {
    history.replaceState(history.state, "", previewUrl(!next));
    pin(next);
  }
  function choose(next: Motion) {
    animate(next);
    try {
      localStorage.setItem("seer.skelecho.motion", next);
    } catch {
      /* Keep this tab's selection. */
    }
  }
  return (
    <PreviewContext.Provider value={pinned}>
      {children}
      {pinned !== null &&
        createPortal(
          <fieldset aria-label="骨架屏预览" className="skelecho-preview">
            <style>{`
          .sk-region { --sk-motion: ${motion === "Still" ? "none" : "sk-" + motion.toLowerCase()};
            ${motion === "Shimmer" ? "" : motion === "Wave" ? "--sk-size:100% 220vh;--sk-sheen:linear-gradient(176deg,transparent 34%,color-mix(in srgb,var(--card) 62%,transparent) 50%,transparent 66%);" : "--sk-sheen:none;"}
          }
          .skelecho-preview, .sk-menu {
            color:var(--foreground);border:1px solid var(--border);box-shadow:var(--shadow-menu);
            font:500 13px/1 var(--font-sans);
          }
          .skelecho-preview {
            position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom, 0px));
            transform:translateX(-50%);width:max-content;max-width:calc(100vw - 24px);
            box-sizing:border-box;margin:0;z-index:1000;display:flex;align-items:center;
            border-radius:9999px;padding:4px;background:var(--muted);
          }
          .skelecho-preview button,.sk-menu [role=menuitemradio] {
            height:34px;padding-inline:clamp(7px,2.4vw,14px);display:flex;
            align-items:center;justify-content:space-between;cursor:pointer;border-radius:9999px;
          }
          .skelecho-preview button[aria-pressed=true] {background:var(--card);box-shadow:var(--shadow-subtle)}
          .skelecho-preview button[aria-haspopup] {width:clamp(90px,26vw,110px)}
          .skelecho-preview [aria-expanded=true] svg {transform:rotate(180deg)}
          .skelecho-preview i {height:16px;width:1px;margin-inline:3px;background:var(--border)}
          .sk-menu {background:var(--popover);padding:5px;width:144px;border-radius:16px;max-height:var(--available-height);overflow:auto}
          .sk-menu [role=menuitemradio] {border-radius:10px}
          .sk-menu [data-highlighted],.skelecho-preview button:hover {background:var(--accent)}
          .sk-menu [role=menuitemradio]:focus-visible,.skelecho-preview button:focus-visible {outline:2px solid var(--ring);outline-offset:-2px}
        `}</style>
            <button type="button" aria-pressed={!pinned} onClick={() => select(false)}>
              Original
            </button>
            <button type="button" aria-pressed={pinned} onClick={() => select(true)}>
              SkelEcho
            </button>
            <i aria-hidden="true" />
            <Menu.Root
              modal={false}
              onOpenChangeComplete={(open) => {
                if (open) currentOption.current?.focus({ preventScroll: true });
              }}
            >
              <Menu.Trigger>
                {motion}
                <ChevronDown size={14} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner side="top" align="end" sideOffset={8} className="z-[1001]">
                  <Menu.Popup className="sk-menu" aria-label="动画效果">
                    <Menu.RadioGroup value={motion} onValueChange={choose}>
                      {motions.map((item) => (
                        <Menu.RadioItem
                          key={item}
                          value={item}
                          closeOnClick
                          ref={item === motion ? currentOption : undefined}
                        >
                          {item}
                          <Menu.RadioItemIndicator>
                            <Check size={14} />
                          </Menu.RadioItemIndicator>
                        </Menu.RadioItem>
                      ))}
                    </Menu.RadioGroup>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </fieldset>,
          document.body,
        )}
    </PreviewContext.Provider>
  );
}
