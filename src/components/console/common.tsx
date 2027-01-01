"use client";

import {
  ArrowRight,
  type LucideIcon,
  ScrollText,
  Search as SearchIcon,
  ShieldAlert,
} from "lucide-react";
import { type ComponentProps, type ReactNode, useRef } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  InputGroup,
  InputGroupAddon,
  InputGroupButton,
  InputGroupInput,
} from "@/components/ui/input-group";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Placeholder } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { cn } from "@/lib/utils";

export function AuditLink() {
  return (
    <Button variant="outline" nativeButton={false} render={<a href="/admin/audit" />}>
      <ScrollText data-icon="inline-start" />
      查看审计日志
    </Button>
  );
}
export function Hint({
  title,
  children,
  href,
  label,
  icon: Icon = ShieldAlert,
}: {
  title: string;
  children: ReactNode;
  href?: string;
  label?: string;
  icon?: LucideIcon;
}) {
  return (
    <Alert role="note" className="adm-hint">
      <Icon />
      <AlertTitle>{title}</AlertTitle>
      <AlertDescription>{children}</AlertDescription>
      {href && (
        <a className="adm-link" href={href}>
          <ArrowRight />
          {label}
        </a>
      )}
    </Alert>
  );
}
export function Details({ items }: { items: [string, ReactNode][] }) {
  return (
    <dl className="adm-fields">
      {items.map(([label, value]) => (
        <div key={label}>
          <dt>{label}</dt>
          <dd>{value ?? "—"}</dd>
        </div>
      ))}
    </dl>
  );
}
type Tone = "success" | "warning" | "destructive" | "info" | "muted";
export function Status({ tone = "muted", children }: { tone?: Tone; children: ReactNode }) {
  return (
    <Badge variant="secondary" className="adm-status" data-tone={tone}>
      {children}
    </Badge>
  );
}
export function Tile({ icon: Icon, tone = "muted" }: { icon: LucideIcon; tone?: Tone }) {
  return (
    <span className="adm-tile" data-tone={tone}>
      <Icon aria-hidden="true" />
    </span>
  );
}
export function AvatarName({
  name,
  title,
  subtitle,
  tone,
  large,
}: {
  name: string;
  title?: ReactNode;
  subtitle: ReactNode;
  tone?: Tone;
  large?: boolean;
}) {
  const colors = ["info", "success", "warning", "destructive", "muted"] as const;
  return (
    <span className="adm-person">
      <Avatar size={large ? "lg" : "default"}>
        <AvatarFallback data-tone={tone ?? colors[(name.codePointAt(0) ?? 0) % colors.length]}>
          {[...name.trim()][0]?.toUpperCase() ?? "?"}
        </AvatarFallback>
      </Avatar>
      <span className="adm-label">
        <strong>{title ?? name}</strong>
        <small>{subtitle}</small>
      </span>
    </span>
  );
}

export function Task({
  open,
  close,
  title,
  description,
  children,
  wide = false,
  className,
}: {
  open: boolean;
  close: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  wide?: boolean;
  className?: string;
}) {
  const trigger = useRef<HTMLElement | null>(null);
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!value) close();
      }}
    >
      <DialogContent
        className={cn("adm-dialog", wide && "adm-dialog-wide", className)}
        finalFocus={() => trigger.current}
        initialFocus={() => {
          trigger.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          return true;
        }}
      >
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          {description && <DialogDescription>{description}</DialogDescription>}
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}
export function Search({
  label,
  submit,
  ...props
}: { label: string; submit?: string } & ComponentProps<typeof InputGroupInput>) {
  return (
    <InputGroup className="adm-search">
      <InputGroupAddon>
        {submit ? (
          <InputGroupButton type="submit" aria-label={submit} size="icon-sm">
            <SearchIcon />
          </InputGroupButton>
        ) : (
          <SearchIcon aria-hidden="true" />
        )}
      </InputGroupAddon>
      <InputGroupInput
        type="search"
        name="q"
        aria-label={label}
        autoComplete="off"
        maxLength={80}
        {...props}
      />
    </InputGroup>
  );
}
export function Choice({
  label,
  items,
  ...props
}: { label: string; items: Record<string, string> } & ComponentProps<typeof NativeSelect>) {
  return (
    <NativeSelect aria-label={label} {...props}>
      {Object.entries(items).map(([value, label]) => (
        <NativeSelectOption key={value} value={value}>
          {label}
        </NativeSelectOption>
      ))}
    </NativeSelect>
  );
}

export function fields(form: HTMLFormElement) {
  return Object.fromEntries(Array.from(new FormData(form), ([key, value]) => [key, String(value)]));
}

export function FieldPlaceholders({ labels }: { labels: string[] }) {
  return <Details items={labels.map((label) => [label, <Placeholder key={label} />])} />;
}
export function RowPlaceholders({
  count = 3,
  people = false,
  status = false,
}: {
  count?: number;
  people?: boolean;
  status?: boolean;
}) {
  return (
    <div className="adm-rows">
      {Array.from({ length: count }, (_, index) => index + 1).map((slot) => (
        <div key={slot} className="adm-row">
          <Placeholder className={people ? "sk-face" : "adm-tile"} />
          <span className="adm-label">
            <strong>
              <Placeholder />
            </strong>
            <small>
              <Placeholder className="sk-sub" />
            </small>
          </span>
          {status && <Placeholder className="sk-tag" />}
          <Placeholder className="sk-icon" />
        </div>
      ))}
    </div>
  );
}

// The loaded tables share these headings and the same column visibility rules.
export const tableColumns = {
  users: ["账户", "平台角色", "权限组", "双重验证", "最近登录", "账户状态"],
  events: ["时间", "操作人", "操作", "对象", "结果", "事件编号"],
  apps: ["应用 / 客户端 ID", "访问条件", "网络", "双重验证", "个人中心", "状态", "凭据交付"],
};
export function TablePlaceholder({ kind }: { kind: keyof typeof tableColumns | "recent" }) {
  const recent = kind === "recent";
  const columns = recent ? tableColumns.events.slice(0, 5) : tableColumns[kind];
  const rows = recent ? 3 : kind === "apps" ? 4 : kind === "events" ? 8 : 7;
  return (
    <Table className={"adm-table adm-" + kind}>
      <TableHeader className={recent ? "sr-only" : undefined}>
        <TableRow>
          {columns.map((label) => (
            <TableHead key={label}>{label}</TableHead>
          ))}
          <TableHead />
        </TableRow>
      </TableHeader>
      <TableBody>
        {[1, 2, 3, 4, 5, 6, 7, 8].slice(0, rows).map((row) => (
          <TableRow key={row}>
            {columns.map((label, index) => (
              <TableCell key={label}>
                {index === 0 && (kind === "apps" || kind === "users") ? (
                  <span className="adm-person">
                    <Placeholder className={kind === "users" ? "sk-face" : "adm-tile"} />
                    <span className="adm-label">
                      <strong>
                        <Placeholder />
                      </strong>
                      <small>
                        <Placeholder className="sk-sub" />
                      </small>
                    </span>
                  </span>
                ) : (!recent && index === 0) || (index === 2 && kind === "events") ? (
                  <span className="adm-label">
                    <strong>
                      <Placeholder />
                    </strong>
                    <small className={index === 2 ? "adm-narrow" : undefined}>
                      <Placeholder className="sk-sub" />
                    </small>
                  </span>
                ) : (
                  <Placeholder
                    className={
                      ["双重验证", "账户状态", "状态", "结果"].includes(label)
                        ? "sk-tag"
                        : undefined
                    }
                  />
                )}
              </TableCell>
            ))}
            <TableCell>
              <Placeholder className="sk-icon" />
            </TableCell>
          </TableRow>
        ))}
      </TableBody>
    </Table>
  );
}
