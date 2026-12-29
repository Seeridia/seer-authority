"use client";

import {
  ArrowRight,
  ChevronLeft,
  ChevronRight,
  type LucideIcon,
  ScrollText,
  Search as SearchIcon,
  ShieldAlert,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ComponentProps, type ReactNode, useRef, useState } from "react";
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
import { useResource } from "@/components/workspace";
import { cn } from "@/lib/utils";
import type { Page } from "./model";
import { useAdmin } from "./proof";

export function Heading({
  title,
  mobile = false,
  description,
  children,
}: {
  title: string;
  mobile?: boolean;
  description?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={mobile ? "adm-heading adm-between" : "adm-heading adm-between adm-wide"}>
      <div>
        <h1>{title}</h1>
        {description && <p>{description}</p>}
      </div>
      {children}
    </div>
  );
}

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
}: {
  open: boolean;
  close: () => void;
  title: string;
  description?: ReactNode;
  children: ReactNode;
  wide?: boolean;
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
        className={cn("adm-dialog", wide && "adm-dialog-wide")}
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

// Text searches stay in component memory. Only opaque IDs and filters are shareable.
export function useList<T>(
  resource: "users" | "audit" | "operations",
  allowed: string[],
  limit: number,
) {
  const { revision } = useAdmin();
  const params = useSearchParams();
  const [term, setTerm] = useState("");
  const [history, setHistory] = useState<string[]>([]);
  const query = new URLSearchParams();
  for (const key of allowed) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const current = query.toString();
  const cursor = params.get("cursor");
  if (cursor) query.set("cursor", cursor);
  query.set("limit", String(limit));
  const value = (key: string) => (key === "q" ? term : (params.get(key) ?? ""));
  const result = useResource<Page<T>>(
    term ? `admin/${resource}/search` : `admin/${resource}?${query}`,
    revision,
    term ? JSON.stringify({ ...Object.fromEntries(query), q: term }) : undefined,
  );
  function visit(search: string, next?: string | null) {
    const q = new URLSearchParams(search);
    if (next) q.set("cursor", next);
    window.history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : ""));
  }
  function apply(changes: Record<string, string>) {
    const next = new URLSearchParams(current);
    for (const [key, raw] of Object.entries(changes)) {
      const v = raw.trim();
      if (key === "q") setTerm(v);
      else if (allowed.includes(key)) {
        if (v) next.set(key, v);
        else next.delete(key);
      }
    }
    setHistory([]);
    visit(next.toString());
  }
  function reset() {
    setTerm("");
    setHistory([]);
    visit("");
  }
  function pager(label?: ReactNode) {
    const data = result.data;
    if (!data) return null;
    const count = Math.max(1, Math.ceil(data.total / limit));
    const index = history.length + 1;
    const next = data.nextCursor;
    return (
      <div className="adm-pagination">
        {label && <span className="adm-wide">{label}</span>}
        {cursor || next ? (
          <div className="adm-pages">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="上一页"
              disabled={!cursor}
              onClick={() => {
                visit(current, history.at(-1));
                setHistory(history.slice(0, -1));
              }}
            >
              <ChevronLeft />
            </Button>
            <span aria-current="page">{index}</span>
            <span> / {count}</span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="下一页"
              disabled={!next}
              onClick={() => {
                visit(current, next);
                setHistory([...history, cursor ?? ""]);
              }}
            >
              <ChevronRight />
            </Button>
          </div>
        ) : (
          <span className="adm-wide">第 1 页，共 1 页</span>
        )}
      </div>
    );
  }
  return { result, current, term, value, reset, apply, pager };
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
