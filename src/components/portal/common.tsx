"use client";

import { ChevronRight, Info, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <header className="ac-page-heading ac-desktop">
      <div>
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      {action}
    </header>
  );
}

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title?: string;
  action?: ReactNode;
  children: ReactNode;
  className?: string;
}) {
  return (
    <Card className={cn("ac-panel", className)}>
      {title && (
        <div className="ac-heading">
          <h2>{title}</h2>
          {action}
        </div>
      )}
      {children}
    </Card>
  );
}

export function Initial({ name }: { name: string }) {
  return (
    <Avatar className="ac-initial" aria-hidden="true">
      <AvatarFallback>{Array.from(name)[0]?.toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}

export function GithubMark() {
  return <span className="github-mark" aria-hidden="true" />;
}

export type Tone = "info" | "neutral" | "success" | "warning" | "danger";
export function StatusBadge({ children, tone = "success" }: { children: ReactNode; tone?: Tone }) {
  return (
    <Badge className="ac-badge" data-tone={tone} variant="secondary">
      {children}
    </Badge>
  );
}

export function Tile({ children, tone = "info" }: { children: ReactNode; tone?: Tone }) {
  return (
    <span className="ac-tile" data-tone={tone} aria-hidden="true">
      {children}
    </span>
  );
}

export function Detail({ title, detail }: { title: ReactNode; detail?: ReactNode }) {
  return (
    <span className="ac-detail">
      <strong>{title}</strong>
      {detail && <span>{detail}</span>}
    </span>
  );
}

export function Row({
  icon,
  tone,
  title,
  detail,
  trailing,
  href,
  onClick,
  label,
}: {
  icon: ReactNode;
  tone?: Tone;
  title: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
  href?: string;
  onClick?: () => void;
  label?: string;
}) {
  const body = (
    <>
      <Tile tone={tone}>{icon}</Tile>
      <Detail title={title} detail={detail} />
      {trailing}
      {(href || onClick) && <ChevronRight className="ac-chevron" aria-hidden="true" />}
    </>
  );
  if (href)
    return (
      <a href={href} className="ac-row" aria-label={label}>
        {body}
      </a>
    );
  if (onClick)
    return (
      <button type="button" className="ac-row" aria-label={label} onClick={onClick}>
        {body}
      </button>
    );
  return <div className="ac-row">{body}</div>;
}

export function Note({
  children,
  icon: Icon = Info,
  className,
}: {
  children: ReactNode;
  icon?: LucideIcon;
  className?: string;
}) {
  return (
    <p className={cn("ac-note", className)}>
      <Icon aria-hidden="true" />
      {children}
    </p>
  );
}

export function Task({
  title,
  description,
  children,
  close,
  busy = false,
}: {
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  close?: () => void;
  busy?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close?.();
      }}
    >
      <DialogContent className="ac-task" showCloseButton={!!close && !busy}>
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function TaskActions({
  busy,
  cancel,
  label,
  destructive,
  disabled,
}: {
  busy: boolean;
  cancel: () => void;
  label: string;
  destructive?: boolean;
  disabled?: boolean;
}) {
  return (
    <DialogFooter>
      <Button type="button" variant="outline" disabled={busy} onClick={cancel}>
        取消
      </Button>
      <Button
        type="submit"
        variant={destructive ? "destructive" : "default"}
        disabled={busy || disabled}
      >
        {busy && <Spinner />}
        {label}
      </Button>
    </DialogFooter>
  );
}

export function fullTime(iso: string) {
  return new Date(iso).toLocaleString("zh-CN", {
    dateStyle: "medium",
    timeStyle: "short",
    hour12: false,
  });
}

export function shortTime(iso: string) {
  const date = new Date(iso);
  const today = new Date();
  const yesterday = new Date(today);
  yesterday.setDate(today.getDate() - 1);
  const day =
    date.toDateString() === today.toDateString()
      ? "今天"
      : date.toDateString() === yesterday.toDateString()
        ? "昨天"
        : date.toLocaleDateString("zh-CN", {
            year: date.getFullYear() === today.getFullYear() ? undefined : "numeric",
            month: "long",
            day: "numeric",
          });
  return `${day} ${date.toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit", hour12: false })}`;
}
