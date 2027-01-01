"use client";

import { ChevronLeft, ChevronRight } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { useResource } from "@/components/workspace";
import type { Page } from "./model";
import { useAdmin } from "./proof";

// Opaque cursors belong to a browser history entry. A private search and its
// cursors must disappear together on reload, never leaking into the address bar.
function readTrail(): string[] {
  return typeof window === "undefined" ? [] : (window.history.state?.seerTrail ?? []);
}

export function useList<T>(
  resource: "users" | "audit" | "operations",
  allowed: string[],
  limit: number,
) {
  const { revision } = useAdmin();
  const params = useSearchParams();
  const [term, setTerm] = useState("");
  const [trail, setTrail] = useState(readTrail);
  const [privateCursor, setPrivateCursor] = useState("");
  useEffect(() => {
    function restore() {
      setTrail(readTrail());
      setTerm("");
      setPrivateCursor("");
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const query = new URLSearchParams();
  for (const key of allowed) {
    const value = params.get(key);
    if (value) query.set(key, value);
  }
  const current = query.toString();
  const cursor = term ? privateCursor : params.get("cursor");
  if (cursor) query.set("cursor", cursor);
  query.set("limit", String(limit));
  const value = (key: string) => (key === "q" ? term : (params.get(key) ?? ""));
  const result = useResource<Page<T>>(
    term ? `admin/${resource}/search` : `admin/${resource}?${query}`,
    revision,
    term ? JSON.stringify({ ...Object.fromEntries(query), q: term }) : undefined,
  );
  function move(next: string, pages: string[]) {
    setTrail(pages);
    if (term) {
      setPrivateCursor(next);
      return;
    }
    const q = new URLSearchParams(current);
    if (next) q.set("cursor", next);
    window.history.pushState({ seerTrail: pages }, "", location.pathname + (q.size ? `?${q}` : ""));
  }
  function first(filters: URLSearchParams, text: string) {
    setTerm(text);
    setPrivateCursor("");
    setTrail([]);
    const url = location.pathname + (filters.size ? `?${filters}` : "");
    window.history.replaceState({}, "", url);
  }
  function apply(changes: Record<string, string>) {
    const next = new URLSearchParams(current);
    for (const key of allowed) {
      const v = changes[key]?.trim();
      if (v === undefined) continue;
      if (v) next.set(key, v);
      else next.delete(key);
    }
    first(next, changes.q?.trim() ?? term);
  }
  function reset() {
    first(new URLSearchParams(), "");
  }
  function pager(label?: ReactNode) {
    const data = result.data;
    if (!data) return null;
    const count = Math.max(1, Math.ceil(data.total / limit));
    // A shared URL can start midway through a result with no preceding cursors.
    const index = cursor && trail[0] !== "" ? null : trail.length + 1;
    const next = data.nextCursor;
    return (
      <div className="adm-pagination">
        {label && <span className="adm-wide">{label}</span>}
        {cursor || next ? (
          <div className="adm-pages">
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={cursor && !trail.length ? "返回第一页" : "上一页"}
              disabled={!cursor || result.refreshing}
              onClick={() => move(trail.at(-1) ?? "", trail.slice(0, -1))}
            >
              <ChevronLeft />
            </Button>
            <span aria-live="polite">
              {index ? (
                <>
                  <span aria-current="page">{index}</span> / {count}
                </>
              ) : (
                `共 ${count} 页`
              )}
            </span>
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label="下一页"
              disabled={!next || result.refreshing}
              onClick={() => next && move(next, [...trail, cursor ?? ""])}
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
