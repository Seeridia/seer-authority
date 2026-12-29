"use client";
import { ArrowUpRight, Check, Copy, LockKeyhole } from "lucide-react";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { presetName, type TokenList, type TokenView } from "@/lib/management";
import { Status } from "./common";

export const home = "/admin/tokens";
export const docs = "https://authority-docs.seeridia.top/management/";
export const labels = { read: "只读", apps: "应用管理", full: "完整管理", custom: "自定义" };
export function permission(t: Pick<TokenView, "scopes" | "apps">) {
  return labels[presetName(t.scopes, t.apps)];
}
export function audience(t: Pick<TokenView, "apps">, apps: TokenList["apps"]) {
  return (
    t.apps?.map((id) => apps.find((a) => a.id === id)?.name ?? "已移除的应用").join("、") ??
    "所有应用（含新增应用）"
  );
}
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
export function TokenHeading({
  title,
  description,
  children,
  mcp = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  children?: ReactNode;
  mcp?: boolean;
}) {
  return (
    <div className="sa-title pat-heading">
      <h1>{title}</h1>
      <External mcp={mcp} />
      {description && <p>{description}</p>}
      {children}
    </div>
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
export function useCopy() {
  const [message, setMessage] = useState("");
  useEffect(() => {
    if (!message) return;
    const timer = window.setTimeout(() => setMessage(""), 4000);
    return () => window.clearTimeout(timer);
  }, [message]);
  return {
    copy: async (value: string, done: string) => {
      try {
        await navigator.clipboard.writeText(value);
        setMessage(done);
      } catch {
        setMessage("无法访问剪贴板。请选择文本后手动复制。");
      }
    },
    feedback: message ? (
      <div role="status" className="pat-feedback" data-error={message.startsWith("无法")}>
        {!message.startsWith("无法") && <Check />}
        {message}
      </div>
    ) : null,
  };
}
export function CopyBlock({
  label,
  text,
  copy,
}: {
  label: string;
  text: string;
  copy: () => void;
}) {
  return (
    <div className="pat-code">
      <div>
        <span>{label}</span>
        <Button
          type="button"
          aria-label={"复制 " + label}
          variant="ghost"
          size="icon-xs"
          onClick={copy}
        >
          <Copy />
        </Button>
      </div>
      <pre dir="ltr">
        <code>{text}</code>
      </pre>
    </div>
  );
}
