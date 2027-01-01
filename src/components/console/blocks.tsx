"use client";
import { ArrowUpRight, Check, Copy } from "lucide-react";
import { type ReactNode, useRef, useState } from "react";
import { useResource } from "@/components/workspace";
import { type Application, type Book, effective, type Subject, type TestCase } from "@/lib/policy";
import { useCopy } from "./copy";
import copyStyles from "./copy.module.css";
import { useAdmin } from "./proof";

export type UserRow = Subject & { username: string | null; version: number };
export type Snapshot = {
  book: Book;
  apps: Application[];
  people: UserRow[];
  groups: { key: string; name: string }[];
  version: number;
  testVersion: number;
  tests: TestCase[];
  history: { version: number; at: string; book: Book }[];
  sessions: {
    ref: string;
    proof: boolean;
    userId: string;
    clientId: string;
    at: string;
    until: string;
  }[];
  notices: { clientId: string; state: string; count: number }[];
  daily: { clientId: string | null; day: string; decision: string; count: number }[];
  at: string;
  github: boolean;
  email: boolean;
  frameOrigin?: string;
  privateFrameOrigin?: string;
  issuer: string;
};
export function frameFor(data: Snapshot, app: Application) {
  return app.private || effective(data.book, app).privateNetwork
    ? { label: "私网同页登录入口", origin: data.privateFrameOrigin }
    : { label: "公网同页登录入口", origin: data.frameOrigin };
}
export function useSnapshot() {
  const { revision } = useAdmin();
  return useResource<Snapshot>("admin/policies", revision);
}
export const verdict = { allow: "允许", deny: "阻止", verify: "需要验证", unknown: "条件未知" };
export const duration = (m: number) => (m % 60 ? m + " 分钟" : m / 60 + " 小时");
export function Title({
  title,
  sub,
  children,
}: {
  title: string;
  sub?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className="sa-title">
      <div>
        <h1>{title}</h1>
        {sub && <p>{sub}</p>}
      </div>
      {children}
    </div>
  );
}
export function Panel({
  title,
  action,
  children,
}: {
  title: string;
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <section className="sa-panel">
      <header>
        <h2>{title}</h2>
        {action}
      </header>
      {children}
    </section>
  );
}
export function Metrics({ items }: { items: [string, ReactNode, string, string][] }) {
  return (
    <div className="sa-metrics">
      {items.map(([label, count, detail, url]) => (
        <a key={label} href={url}>
          <div>
            {label}
            <ArrowUpRight />
          </div>
          <strong>{count}</strong>
          <small>{detail}</small>
        </a>
      ))}
    </div>
  );
}
export function Chart({ values }: { values: { day: string; count: number }[] }) {
  const high = Math.max(...values.map((v) => v.count), 1);
  return (
    <div className="sa-bars">
      {values.map(({ day, count }) => (
        <div key={day} title={day + " · " + count}>
          <small>{count}</small>
          <i style={{ height: Math.max(2, (100 * count) / high) + "px" }} />
          <small>
            {new Intl.DateTimeFormat("zh-CN", {
              weekday: "short",
              timeZone: "Asia/Shanghai",
            }).format(new Date(day))}
          </small>
        </div>
      ))}
    </div>
  );
}
export function TableList({
  heads,
  rows,
  empty = "暂无记录",
}: {
  heads: string[];
  rows: { id: string; cells: ReactNode[] }[];
  empty?: string;
}) {
  return (
    <div className="sa-grid">
      <table>
        <thead>
          <tr>
            {heads.map((h) => (
              <th key={h}>{h}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              {row.cells.map((cell, i) => (
                <td key={heads[i]} data-label={heads[i]}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {!rows.length && <p>{empty}</p>}
    </div>
  );
}
export function CopyValue({ value, label = "复制" }: { value: string; label?: string }) {
  const clipboard = useCopy();
  const { status } = clipboard;
  return (
    <div className={`sa-code ${copyStyles.row}`}>
      <code key={value} ref={clipboard.target}>
        {value}
      </code>
      <button type="button" aria-label={label} title={label} onClick={clipboard.copy}>
        {status && !status.failed ? <Check /> : <Copy />}
        {status?.failed ? "重试" : <span role="status">{status?.message}</span>}
      </button>
      {status?.failed && clipboard.feedback}
    </div>
  );
}
export function Tabs({
  value,
  items,
  onChange,
}: {
  value: string;
  items: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div className="sa-tabs">
      {items.map((name) => (
        <button
          type="button"
          key={name}
          aria-current={value === name}
          onClick={() => onChange(name)}
        >
          {name}
        </button>
      ))}
    </div>
  );
}
export function options(data: Snapshot) {
  return [
    { id: "everyone", name: "所有已启用账户" },
    ...data.groups.map((x) => ({ id: "group:" + x.key, name: "权限组 · " + x.name })),
    ...data.people.map((x) => ({
      id: "user:" + x.id,
      name: "用户 · " + x.name + (x.username ? " @" + x.username : ""),
    })),
    ...data.book.sets.map((x) => ({ id: "set:" + x.id, name: "条件组 · " + x.name })),
  ];
}
export function Picker({
  items,
  value,
  change,
}: {
  items: { id: string; name: string }[];
  value: string[];
  change: (v: string[]) => void;
}) {
  const [query, search] = useState("");
  const field = useRef<HTMLInputElement>(null);
  const term = query.trim().toLowerCase();
  const matches = term
    ? items.filter((x) => (x.name + " " + x.id).toLowerCase().includes(term))
    : items;
  const selected = new Set(value);
  const hidden = term ? selected.size - matches.filter((x) => selected.has(x.id)).length : 0;
  return (
    <div className="sa-picker">
      {(items.length > 6 || query) && (
        <>
          <input
            type="search"
            ref={field}
            placeholder="搜索名称或标识"
            aria-label="搜索名称或标识"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
          <p className="sa-picker-summary">
            <span role="status">
              {term && (matches.length ? `匹配 ${matches.length} 项 · ` : "没有匹配项 · ")}
              已选 {selected.size} 项{hidden > 0 && `，其中 ${hidden} 项未显示`}
            </span>
            {query && (
              <button
                type="button"
                className="adm-link"
                onClick={() => {
                  search("");
                  field.current?.focus();
                }}
              >
                清除搜索
              </button>
            )}
          </p>
        </>
      )}
      <div>
        {matches.map((x) => (
          <label key={x.id}>
            <input
              type="checkbox"
              checked={selected.has(x.id)}
              onChange={(e) =>
                change(e.target.checked ? [...value, x.id] : value.filter((v) => v !== x.id))
              }
            />
            {x.name}
          </label>
        ))}
        {!items.length && <small>暂无可选项</small>}
      </div>
    </div>
  );
}
