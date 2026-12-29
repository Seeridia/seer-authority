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
import { useEffect, useState } from "react";
import { Input } from "@/components/ui/input";
import { Loading, useResource, when } from "@/components/workspace";
import { useSnapshot } from "./blocks";
import { RowPlaceholders, Task } from "./common";
import { decisions, type Event, type Page } from "./model";

function Results() {
  const snapshot = useSnapshot();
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
  return (
    <>
      <Input
        aria-label="搜索控制台"
        placeholder="搜索应用、用户、权限组、策略或请求 ID"
        maxLength={80}
        value={query}
        onChange={(e) => change(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Enter" && !e.nativeEvent.isComposing)
            document.querySelector<HTMLAnchorElement>(".sa-hits a")?.click();
        }}
      />
      <Loading {...snapshot} skeleton={<RowPlaceholders count={2} />}>
        {data && (
          <div className="sa-hits">
            {entries.map(({ title, hint, href, kind, icon: Icon }) => (
              <a href={href} key={href}>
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
              <a href={"/admin/audit?requestId=" + encodeURIComponent(row.requestId)} key={row.id}>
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
            {term && audit.error && <small>暂时无法搜索审计日志，请稍后重试。</small>}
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
        className="sa-find"
        type="button"
        aria-label="搜索控制台"
        aria-keyshortcuts="Control+k Meta+k"
        onClick={() => toggle(true)}
      >
        <Search />
        <span>搜索</span>
        <kbd>⌘ K</kbd>
      </button>
      {open && (
        <Task open close={() => toggle(false)} title="搜索控制台">
          <Results />
        </Task>
      )}
    </>
  );
}
