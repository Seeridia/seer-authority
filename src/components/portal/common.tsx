"use client";

import type { ReactNode, RefObject } from "react";
import { Avatar, AvatarFallback, AvatarImage } from "@/components/ui/avatar";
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
import { Placeholder } from "@/components/ui/skeleton";
import { Spinner } from "@/components/ui/spinner";
import { cn } from "@/lib/utils";

export function Icon({ name }: { name: string }) {
  return <span aria-hidden="true" className={`ac-icon ac-icon-${name}`} />;
}
export function More({ href, children }: { href: string; children: ReactNode }) {
  return (
    <a href={href} className="ac-link">
      {children}
      <Icon name="arrow" />
    </a>
  );
}

export function Panel({
  title,
  action,
  children,
  className,
}: {
  title?: ReactNode;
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

export function Initial({ name, avatar }: { name: string; avatar?: string | null }) {
  return (
    <Avatar className="ac-initial" aria-hidden="true">
      {avatar && <AvatarImage alt="" src={avatar} />}
      <AvatarFallback>{Array.from(name)[0]?.toUpperCase()}</AvatarFallback>
    </Avatar>
  );
}

export function ConnectionIcon({ id }: { id: string }) {
  return <Icon name={id === "github" ? "github" : "link"} />;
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
  disabled,
  label,
}: {
  icon: ReactNode;
  tone?: Tone;
  title: ReactNode;
  detail?: ReactNode;
  trailing?: ReactNode;
  href?: string;
  onClick?: () => void;
  disabled?: boolean;
  label?: string;
}) {
  const body = (
    <>
      <Tile tone={tone}>{icon}</Tile>
      <Detail title={title} detail={detail} />
      {trailing}
      {(href || onClick) && <Icon name="next" />}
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
      <button
        type="button"
        className="ac-row"
        aria-label={label}
        disabled={disabled}
        onClick={onClick}
      >
        {body}
      </button>
    );
  return <div className="ac-row">{body}</div>;
}

export function Task({
  icon,
  title,
  description,
  children,
  close,
  initialFocus,
  busy = false,
}: {
  icon?: string;
  title: ReactNode;
  description?: ReactNode;
  children: ReactNode;
  close?: () => void;
  initialFocus?: RefObject<HTMLButtonElement | null>;
  busy?: boolean;
}) {
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close?.();
      }}
    >
      <DialogContent
        className="ac-task"
        initialFocus={initialFocus}
        showCloseButton={!!close && !busy}
      >
        {icon && (
          <Tile tone={icon === "success-dialog" ? "success" : "info"}>
            <Icon name={icon} />
          </Tile>
        )}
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

export function AccountRows({ count = 2, badge = false }: { count?: number; badge?: boolean }) {
  return (
    <div className="ac-rows">
      {Array.from({ length: count }, (_, index) => index + 1).map((slot) => (
        <div key={slot}>
          <div className="ac-row">
            <Placeholder className="ac-tile" />
            <Detail title={<Placeholder />} detail={<Placeholder className="sk-sub" />} />
            {badge && <Placeholder className="sk-tag" />}
            <Placeholder className="sk-icon" />
          </div>
        </div>
      ))}
    </div>
  );
}

export function AppPlaceholders({ shortcuts }: { shortcuts: boolean }) {
  return (
    <div className={shortcuts ? "ac-app-grid ac-shortcuts" : "ac-app-grid"}>
      {[1, 2, 3].map((key) => (
        <div key={key} className="ac-card">
          <div className="ac-app-launch">
            <Placeholder className="ac-tile" />
            <span className="ac-icon-go">
              <Placeholder className="sk-icon" />
            </span>
            <strong>
              <Placeholder />
            </strong>
            <span className="ac-app-info">
              <Placeholder className="sk-sub" />
            </span>
          </div>
        </div>
      ))}
    </div>
  );
}
