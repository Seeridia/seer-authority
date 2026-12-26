"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowUpRight, Check, ChevronRight, Copy, Languages, Link, Menu, Moon, Search, Sun, X } from "lucide-react";
import { authority, prefix, url, type Lang, type SearchItem } from "@/lib/navigation";

function match(items: SearchItem[], query: string, lang: Lang) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  const ranked = items.flatMap((entry) => {
    const title = entry.title.toLowerCase();
    const heading = entry.heading.toLowerCase();
    const body = entry.body.toLowerCase();
    let score = entry.lang === lang ? 2 : 0;
    if (!query.trim() && (entry.heading || entry.lang !== lang)) return [];
    for (const term of terms) {
      if (heading.includes(term)) score += 5;
      else if (title.includes(term)) score += entry.heading ? 1 : 6;
      else if (body.includes(term)) score++;
      else return [];
    }
    return [{ entry, score }];
  });
  return ranked.sort((a, b) => b.score - a.score).slice(0, 18);
}

function SearchBox({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [index, setIndex] = useState<SearchItem[]>();
  const [failed, setFailed] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = match(index ?? [], query, lang);
  const label = zh ? "搜索文档" : "Search docs";

  function open() {
    dialog.current?.showModal();
    input.current?.focus();
    input.current?.select();
    if (index) return;
    setFailed(false);
    fetch(prefix + "/search.json")
      .then((response) => {
        if (!response.ok) throw new Error();
        return response.json();
      })
      .then(setIndex)
      .catch(() => setFailed(true));
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        if (dialog.current?.open) dialog.current.close();
        else open();
      }
    }
    document.addEventListener("keydown", keydown);
    return () => document.removeEventListener("keydown", keydown);
  });
  return <>
    <button type="button" className="search-button" aria-label={label} onClick={open}>
      <Search size={17}/><span>{label}</span><kbd>⌘ K</kbd>
    </button>
    <dialog ref={dialog} className="search-dialog" aria-label={label} onClick={(e) => {
      if (e.target === dialog.current) dialog.current.close();
    }}>
      <div className="search-input">
        <Search size={21}/>
        <input ref={input} aria-label={label} placeholder={zh ? "搜索标题、包名或错误码" : "Search titles, packages or error codes"}
          role="combobox" aria-expanded="true" aria-controls="results" aria-autocomplete="list"
          aria-activedescendant={results.length ? "result-" + active : undefined}
          value={query} onChange={(e) => { setQuery(e.target.value); setActive(0); }}
          onKeyDown={(e) => {
            if (!results.length || e.nativeEvent.isComposing) return;
            if (e.key === "Enter") document.getElementById("result-" + active)?.click();
            if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
            e.preventDefault();
            const next = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
            setActive(next);
            document.getElementById("result-" + next)?.scrollIntoView({ block: "nearest" });
          }}/>
        <button type="button" className="symbol" aria-label={zh ? "关闭" : "Close"} onClick={() => dialog.current?.close()}><X size={18}/></button>
      </div>
      <div role="listbox" id="results" aria-label={zh ? "搜索结果" : "Search results"}>
        {results.map(({ entry }, i) => (
          <a id={"result-" + i} key={i} role="option" aria-selected={i === active} tabIndex={-1}
            href={url(entry.lang, entry.slug) + (entry.query ?? "") + (entry.id ? "#" + entry.id : "")}
            onClick={() => dialog.current?.close()}>
            <small>{entry.lang === "zh" ? "中文" : "EN"}</small>
            {entry.title} {entry.heading && <><ChevronRight size={14}/>{entry.heading}</>}
          </a>
        ))}
      </div>
      {!results.length && <p role="status">{failed ? (zh ? "索引加载失败，关闭后重试。" : "Close and retry loading the index.") :
        index ? (zh ? "没有匹配项，试试 SDK 或 OIDC。" : "No matches. Try SDK or OIDC.") : (zh ? "正在加载…" : "Loading…")}</p>}
    </dialog>
  </>;
}

export function Controls({ lang, path, children }: { lang: Lang; path: string; children: ReactNode }) {
  const zh = lang === "zh";
  const target = zh ? "en" : "zh";
  const menu = useRef<HTMLDialogElement>(null);
  return <div className="controls">
    <SearchBox lang={lang}/>
    <a className="language" href={url(target, path)} hrefLang={target} lang={target} aria-label={zh ? "English" : "中文"}
      onClick={(e) => {
        if (path === "quickstarts") {
          e.currentTarget.search = document.getElementById("route-link")?.dataset.query ?? "";
          e.currentTarget.hash = location.hash === "#selected-guide" ? location.hash : "";
        }
      }}><Languages size={18}/>{zh ? "EN" : "中文"}</a>
    <button type="button" className="symbol" aria-label={zh ? "切换颜色主题" : "Toggle color scheme"} onClick={() => {
      const root = document.documentElement;
      const theme = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = theme;
      try { localStorage.setItem("seer-docs-theme", theme); } catch {}
    }}><Sun className="sun" size={19}/><Moon className="moon" size={18}/></button>
    <a className="repo-link" href={authority}>GitHub <ArrowUpRight size={14}/></a>
    <button type="button" className="symbol menu-button" onClick={() => menu.current?.showModal()} aria-label={zh ? "打开导航" : "Open navigation"}><Menu size={21}/></button>
    <dialog ref={menu} className="menu-dialog" aria-label={zh ? "站点导航" : "Site navigation"} onClick={(e) => {
      if (e.target === menu.current || (e.target as Element).closest("a")) menu.current?.close();
    }}>
      <div>
        <button className="symbol" type="button" onClick={() => menu.current?.close()} aria-label={zh ? "关闭" : "Close"}><X size={20}/></button>
        {children}
        <a href={authority}>GitHub <ArrowUpRight size={14}/></a>
      </div>
    </dialog>
  </div>;
}

export function CopyButton({ lang, query }: { lang: Lang; query?: string }) {
  const zh = lang === "zh";
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const link = query !== undefined;
  const label = state === "done" ? (zh ? "已复制" : "Copied") : state === "failed" ? (zh ? "请手动复制" : "Copy manually")
    : link ? (zh ? "复制路径链接" : "Copy guide link") : (zh ? "复制代码" : "Copy code");
  const Icon = state === "done" ? Check : link ? Link : Copy;
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 2200);
    return () => clearTimeout(timer);
  }, [state]);
  return <button type="button" className={link ? "link-copy" : "code-copy"} aria-label={label} aria-live="polite" title={label}
    id={link ? "route-link" : undefined} data-query={query} onClick={async (e) => {
      const code = e.currentTarget.closest("figure")?.querySelector("pre");
      const anchor = link && new URLSearchParams(query).has("pair") ? "#selected-guide" : "";
      const text = link ? location.origin + location.pathname + query + anchor : code?.textContent;
      if (!text) return;
      try {
        await navigator.clipboard.writeText(text);
        setState("done");
      } catch {
        if (link) window.prompt(label, text);
        else if (code) window.getSelection()?.selectAllChildren(code);
        setState("failed");
      }
    }}><Icon size={15}/>{(link || state !== "idle") && label}</button>;
}
