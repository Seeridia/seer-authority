"use client";

import {
  ArrowRight,
  Boxes,
  History,
  LayoutGrid,
  Search,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { type KeyboardEvent as ReactKeyboardEvent, useEffect, useRef, useState } from "react";
import { Input } from "@/components/ui/input";
import { Loading, useResource, when } from "@/components/workspace";
import { useSnapshot } from "./blocks";
import { RowPlaceholders, Task } from "./common";
import { decisions, type Event, type Page } from "./model";

function Results() {
  const snapshot = useSnapshot();
  const field = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [query, change] = useState("");
  const term = query.trim().toLowerCase();
  const [q, search] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => search(term), 240);
    return () => clearTimeout(timer);
  }, [term]);
  const audit = useResource<Page<Event>>(
    q && q === term ? "admin/audit/search" : null,
    0,
    JSON.stringify({ limit: 4, q }),
  );
  const data = snapshot.data;
  const entries = data
    ? [
        ...data.apps.map((x) => ({
          kind: "应用",
          title: x.name,
          hint: x.id,
          href: "/admin/clients/" + encodeURIComponent(x.id),
          icon: LayoutGrid,
        })),
        ...data.people.map((x) => ({
          kind: "用户",
          title: x.name,
          hint: x.username ? "@" + x.username : "",
          href: "/admin/users/" + encodeURIComponent(x.id),
          icon: UserRound,
        })),
        ...data.groups.map((x) => ({
          kind: "权限组",
          title: x.name,
          hint: x.key,
          href: "/admin/groups?group=" + encodeURIComponent(x.key),
          icon: Boxes,
        })),
        ...data.book.rules.map((x) => ({
          kind: "策略",
          title: x.name,
          hint: x.effect === "deny" ? "阻止" : "允许",
          href: "/admin/policies?rule=" + encodeURIComponent(x.id),
          icon: ShieldCheck,
        })),
      ]
        .filter((x) => (x.kind + " " + x.title + " " + x.hint).toLowerCase().includes(term))
        .slice(0, 10)
    : [];
  const records = term && q === term ? audit.data?.items : undefined;
  function move(event: ReactKeyboardEvent<HTMLElement>) {
    if (event.nativeEvent.isComposing || event.altKey || event.metaKey || event.ctrlKey) return;
    const links = results.current?.querySelectorAll<HTMLAnchorElement>("a");
    if (!links?.length) return;
    if (event.key === "Enter" && event.target === field.current) {
      event.preventDefault();
      links.item(0).click();
    } else if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      const index = Array.from(links).findIndex((link) => link === event.target);
      const next =
        index < 0 && event.key === "ArrowUp"
          ? links.length - 1
          : index + (event.key === "ArrowDown" ? 1 : -1);
      (links[next] ?? field.current)?.focus();
    }
  }
  return (
    <>
      <Input
        ref={field}
        autoComplete="off"
        aria-label="搜索控制台"
        aria-describedby="console-search-help"
        placeholder="搜索应用、用户、权限组、策略或请求 ID"
        maxLength={80}
        value={query}
        onChange={(e) => change(e.target.value)}
        onKeyDown={move}
      />
      <p className="adm-note" id="console-search-help">
        用 ↑ ↓ 选择结果，按 Enter 打开，Esc 关闭。
      </p>
      <Loading {...snapshot} skeleton={<RowPlaceholders count={2} />}>
        {data && (
          <div className="sa-hits" ref={results}>
            {entries.map(({ title, hint, href, kind, icon: Icon }) => (
              <a href={href} key={href} onKeyDown={move}>
                <Icon />
                <span>
                  {title}
                  <small>
                    {kind}　{hint}
                  </small>
                </span>
                <ArrowRight />
              </a>
            ))}
            {records?.map((row) => (
              <a
                href={"/admin/audit?requestId=" + encodeURIComponent(row.requestId)}
                key={row.id}
                onKeyDown={move}
              >
                <History />
                <span>
                  {row.requestId}
                  <small>
                    {when(row.at)} · {row.targetName ?? row.target ?? "审计事件"}
                  </small>
                </span>
                {decisions[row.decision]}
              </a>
            ))}
            {term && audit.error && (
              <div className="adm-between">
                <small role="alert">暂时无法搜索审计日志。</small>
                <button type="button" className="adm-link" onClick={audit.retry}>
                  重试
                </button>
              </div>
            )}
            {term && !records && !audit.error && <small role="status">正在搜索审计日志…</small>}
            {records && !records.length && !entries.length && (
              <p role="status">没有匹配的结果。请换个关键词。</p>
            )}
          </div>
        )}
      </Loading>
    </>
  );
}
export function CommandSearch() {
  const [open, toggle] = useState(false);
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (
        !(e.ctrlKey || e.metaKey) ||
        e.key.toLowerCase() !== "k" ||
        e.altKey ||
        e.isComposing ||
        document.querySelector('[role="dialog"]')
      )
        return;
      e.preventDefault();
      toggle(true);
    };
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, []);
  return (
    <>
      <button
        className="ws-round"
        title="搜索控制台（⌘ K / Ctrl K）"
        type="button"
        aria-label="搜索控制台"
        aria-keyshortcuts="Control+k Meta+k"
        onClick={() => toggle(true)}
      >
        <Search aria-hidden />
      </button>
      {open && (
        <Task open close={() => toggle(false)} title="搜索控制台">
          <Results />
        </Task>
      )}
    </>
  );
}
