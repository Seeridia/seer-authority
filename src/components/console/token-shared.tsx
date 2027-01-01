"use client";
import { ArrowRight, ArrowUpRight, Copy, LockKeyhole, Plus } from "lucide-react";
import { type ReactNode, useEffect, useRef } from "react";
import { Button } from "@/components/ui/button";
import type { TokenView } from "@/lib/management";
import { Status } from "./common";
import type { useCopy } from "./copy";
import { createPath, type McpTab, returnPath } from "./token-model";

export { audience } from "./token-model";

export function NewTokenLink({ from }: { from?: McpTab }) {
  const link = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    if (window.location.hash !== "#create-token" || !link.current) return;
    link.current.focus();
    window.history.replaceState(
      window.history.state,
      "",
      window.location.pathname + window.location.search,
    );
  }, []);
  return (
    <a ref={link} className={from ? "pat-link" : "sa-primary"} href={createPath(from)}>
      创建令牌 {from === "agent" ? <Plus aria-hidden /> : from && <ArrowRight aria-hidden />}
    </a>
  );
}

// Accept only known entry points. No return URL or form value is carried across pages.
export function cancelNewToken() {
  window.location.replace(returnPath(window.location.search));
}

export const docs = "https://authority-docs.seeridia.top/management/";
export function displayDate(value: string | null) {
  if (!value) return "永不过期";
  const date = new Date(value);
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function lastUse(value: string | null) {
  if (!value) return "尚未使用";
  const d = new Date(value),
    now = new Date();
  if (now.getTime() - d.getTime() < 60_000) return "刚刚";
  const stamp = new Intl.DateTimeFormat("zh-CN", {
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(d);
  if (now.toDateString() === d.toDateString()) return "今天 " + stamp;
  now.setDate(now.getDate() - 1);
  return now.toDateString() === d.toDateString() ? "昨天 " + stamp : displayDate(value);
}
export function TokenStatus({ status }: { status: TokenView["status"] }) {
  const title = {
    active: "有效",
    paused: "已暂停",
    expired: "已过期",
    revoked: "已撤销",
    invalid: "已失效",
  }[status];
  return (
    <Status tone={status === "active" ? "success" : status === "paused" ? "warning" : "muted"}>
      {title}
    </Status>
  );
}
export function External({ mcp = false, children }: { mcp?: boolean; children?: ReactNode }) {
  return (
    <a
      className="pat-link"
      target="_blank"
      rel="noopener noreferrer"
      href={docs + (mcp ? "mcp/" : "")}
    >
      {children ??
        (mcp ? (
          <>
            <span className="pat-desktop">MCP 文档</span>
            <span className="pat-mobile">文档</span>
          </>
        ) : (
          "API 文档"
        ))}
      <ArrowUpRight />
    </a>
  );
}
export function SecretNote({ children }: { children: ReactNode }) {
  return (
    <div className="pat-note">
      <LockKeyhole aria-hidden />
      {children}
    </div>
  );
}
export function CopyBlock({
  label,
  text,
  clipboard,
  copyLabel,
}: {
  label: string;
  text: string;
  clipboard: ReturnType<typeof useCopy>;
  copyLabel?: string;
}) {
  return (
    <div className="pat-code">
      <div>
        <span>{label}</span>
        <Button
          type="button"
          aria-label={copyLabel ?? `复制 ${label}`}
          title={copyLabel}
          variant="ghost"
          size="icon-xs"
          onClick={clipboard.copy}
        >
          <Copy />
        </Button>
      </div>
      <pre dir="ltr">
        <code ref={clipboard.target}>{text}</code>
      </pre>
    </div>
  );
}
