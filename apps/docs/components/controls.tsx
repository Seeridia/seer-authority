"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Link, X, Settings2 } from "lucide-react";
import { label, prefix, sdk, url, type Lang, type SearchItem } from "@/lib/navigation";
import { Asset, Brand } from "./asset";
import { DocLink, savePreference, useVersion, VersionPicker } from "./preferences";

function match(items: SearchItem[], query: string, lang: Lang, release: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  const ranked = items.flatMap((entry) => {
    if (entry.version && entry.version !== release && !terms.some(t => t.includes(entry.version!))) return [];
    const title = entry.title.toLowerCase();
    const heading = entry.heading.toLowerCase();
    const body = entry.body.toLowerCase();
    let score = entry.lang === lang ? 3 : 0;
    if (!query.trim() && (entry.heading || entry.lang !== lang)) return [];
    for (const term of terms) {
      if (entry.identifiers?.some(identifier => identifier.toLowerCase() === term)) score += 12;
      else if (heading.includes(term)) score += 8;
      else if (title.includes(term)) score += entry.heading ? 1 : 6;
      else if (body.includes(term) || entry.identifiers?.some(identifier => identifier.toLowerCase().includes(term))) score++;
      else return [];
    }
    return [{ entry, score }];
  });
  return ranked.sort((a, b) => b.score - a.score).slice(0, 18);
}

export function ThemeToggle({ lang, text = false }: { lang: Lang; text?: boolean }) {
  const zh = lang === "zh";
  return <button type="button" className={text ? "theme-text" : "symbol theme"} aria-label={text ? undefined : zh ? "切换颜色主题" : "Toggle color scheme"}
    onClick={() => {
      const root = document.documentElement;
      const theme = root.dataset.theme === "dark" ? "light" : "dark";
      root.dataset.theme = theme;
      savePreference("seer-docs-theme", theme);
    }}>
    {text ? <><span className="light">{zh ? "使用深色模式" : "Use dark mode"}</span><span className="dark">{zh ? "使用浅色模式" : "Use light mode"}</span></> : <Asset name="moon"/>}
  </button>;
}

export function Controls({ lang, path, children }: { lang: Lang; path: string; children: ReactNode }) {
  const zh = lang === "zh";
  const { release } = useVersion();
  const target = zh ? "en" : "zh";
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [panel, setPanel] = useState<"search" | "menu" | "settings">("search");
  const [index, setIndex] = useState<SearchItem[] | "loading" | "failed">();
  const ready = Array.isArray(index);
  const pending = index === "loading";
  const searchRequest = useRef(0);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const [shortcuts, setShortcuts] = useState<string>();
  const results = ready ? match(index, query, lang, release) : [];
  const search = zh ? "搜索文档" : "Search docs";
  const menu = zh ? "站点导航" : "Site navigation";
  const close = () => dialog.current?.close();
  const controller = process.env.NEXT_PUBLIC_CONSOLE_URL;
  const consoleLink = <a href={controller || url(lang, "manage")}>{zh ? "应用管理" : "Administration"}<Asset name="external"/></a>;
  const language = <DocLink className="language" href={url(target, path)} hrefLang={target} lang={target} aria-label={zh ? "English" : "中文"}
    onClick={e => {
      const params = new URLSearchParams(document.getElementById("route-link")?.dataset.query);
      const pkg = document.querySelector<HTMLElement>("[data-package]")?.dataset.package;
      if (pkg) params.set("package", pkg);
      if (path === "components") params.set("frontend", document.querySelector<HTMLElement>("[data-front]")?.dataset.front ?? "react");
      params.set("version", release);
      e.currentTarget.search = params.toString();
      if (/^#[\w-]+$/.test(location.hash)) e.currentTarget.hash = location.hash;
    }}>{zh ? "EN" : "中文"}</DocLink>;

  function open(next: typeof panel) {
    setPanel(next);
    if (!dialog.current?.open) dialog.current?.showModal();
    requestAnimationFrame(() => {
      dialog.current?.scrollTo(0, 0);
      if (next !== "search") dialog.current?.querySelector<HTMLButtonElement>(".close")?.focus();
      else { input.current?.focus(); input.current?.select(); }
    });
    if (next !== "search" || ready) return;
    const request = ++searchRequest.current;
    setIndex("loading");
    fetch(prefix + "/search.json").then(response => {
      if (!response.ok) throw new Error();
      return response.json();
    }).then(entries => {
      if (request === searchRequest.current) setIndex(Array.isArray(entries) ? entries : "failed");
    }).catch(() => {
      if (request === searchRequest.current) setIndex("failed");
    });
  }
  useEffect(() => {
    function keydown(event: KeyboardEvent) {
      const slash = event.key === "/" && !event.altKey && !event.ctrlKey && !event.metaKey &&
        !dialog.current?.open && !(event.target instanceof HTMLElement && event.target.closest("input, select, textarea, [contenteditable]"));
      if (slash || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        if (dialog.current?.open && panel === "search") close();
        else open("search");
      }
    }
    document.addEventListener("keydown", keydown);
    setShortcuts("Control+k Meta+k");
    return () => document.removeEventListener("keydown", keydown);
  });
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    function resize() { dialog.current?.style.setProperty("--viewport", viewport!.height + "px"); }
    resize();
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);
  function update(value: string) {
    setQuery(value);
    setActive(0);
    document.getElementById("results")?.scrollTo(0, 0);
  }
  const settings=zh?"文档设置":"Reading settings";
  const settingsButton=<button className="symbol" type="button" aria-label={settings} onClick={()=>open("settings")}><Settings2 size={18}/></button>;
  const buttons = <>
    <button type="button" className="symbol" aria-label={search} aria-keyshortcuts={shortcuts} disabled={!shortcuts} onClick={() => open("search")}><Asset name="search"/></button>
    <button type="button" className="symbol menu-open" aria-label={zh ? "打开导航" : "Open navigation"} onClick={() => open("menu")}><Asset name="menu"/></button>
  </>;
  return <header>
    <nav className="header-inner" aria-label={zh ? "主导航" : "Main"}>
      <DocLink href={url(lang)}><Brand/></DocLink>
      <span className="slash">/</span><DocLink className="docs-link" href={url(lang)}>{zh ? "文档" : "Docs"}</DocLink>
      <button type="button" className="search-button" aria-label={search} aria-keyshortcuts={shortcuts} disabled={!shortcuts} onClick={() => open("search")}>
        <Asset name="search"/>{search}<kbd>/</kbd>
      </button>
      <div className="tools">
        <DocLink href={url(lang, "sdk")}>SDK</DocLink>{consoleLink}
        {settingsButton}<ThemeToggle lang={lang}/>
        <a className="symbol" aria-label="GitHub" href={sdk}><Asset name="github"/></a>
        {language}
      </div>
      <div className="mobile-tools">{buttons}</div>
    </nav>
    <dialog onClose={()=>{if(panel==="settings")setPanel("search")}} ref={dialog} className={panel + "-dialog"} aria-label={panel === "settings"?settings:panel === "menu" ? menu : search}
      onClick={e => {
        if (e.target === dialog.current || (e.target as Element).closest("a")) close();
      }}>
      <div className="dialog-body">
        <div className="mobile-bar"><DocLink href={url(lang)}><Brand/></DocLink>{buttons}</div>
        {panel === "settings" ? <div className="reading-options">
          <div><h2>{settings}</h2><button className="symbol close" onClick={close} aria-label={zh?"关闭":"Close"}><X size={18}/></button></div>
          <div>{zh?"外观":"Appearance"}<ThemeToggle lang={lang} text/></div>
          <div>{zh?"语言":"Language"}{language}</div>
          <div><VersionPicker lang={lang}/></div>
          <DocLink href={url(lang,"releases")}>{zh?"查看更新日志":"View changelog"}</DocLink>
        </div> : panel === "menu" ? <>
          <div className="menu-title"><h2>{zh ? "目录" : "Contents"}</h2>
            <button className="symbol close" onClick={close} aria-label={zh ? "关闭" : "Close"}><X size={19}/></button>
          </div>
          {children}
          <div className="menu-tools">{settingsButton}<VersionPicker lang={lang}/><ThemeToggle lang={lang} text/>{language}{consoleLink}<a href={sdk}>GitHub</a></div>
        </> : <>
          <div className="search-input">
            <Asset name="search"/>
            <input ref={input} aria-label={search} placeholder={zh ? "搜索标题、包名或错误码" : "Title, package name or error code"}
              role="combobox" aria-expanded="true" aria-controls="results" aria-autocomplete="list"
              aria-activedescendant={results.length ? "result-" + active : undefined}
              value={query} onChange={e => update(e.target.value)}
              onKeyDown={e => {
                if (!results.length || e.nativeEvent.isComposing) return;
                if (e.key === "Enter") document.getElementById("result-" + active)?.click();
                if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
                e.preventDefault();
                const next = (active + (e.key === "ArrowDown" ? 1 : -1) + results.length) % results.length;
                setActive(next);
                document.getElementById("result-" + next)?.scrollIntoView({ block: "nearest" });
              }}/>
          </div>
          {(ready || pending) && <div className="result-count" role="status">
            {pending ? (zh ? "正在加载搜索结果…" : "Loading search results…") :
              <><span>{String(results.length).padStart(2, "0")}</span>{zh ? "搜索结果" : "Search results"}</>}
          </div>}
          <div role="listbox" id="results" aria-label={zh ? "搜索结果" : "Search results"} aria-busy={pending}>
            {pending && Array.from({length: 9}, (_, i) => (
              <div key={i} className="result-placeholder" aria-hidden="true" inert>
                <span className="tile"/>
                <div><span/><small/></div>
              </div>
            ))}
            {results.map(({ entry }, i) => (
              <DocLink id={"result-" + i} key={i} role="option" aria-selected={i === active} tabIndex={-1}
                href={url(entry.lang, entry.slug) + (entry.query ?? "") + (entry.id ? "#" + entry.id : "")}
                onPointerMove={() => setActive(i)}>
                <span className="tile"><Asset name={entry.slug === "quickstarts" ? "terminal" : entry.slug === "troubleshooting" ? "link" : "settings"}/></span>
                <span>{entry.heading || entry.title}
                  <small>{entry.lang === lang ? "" : entry.lang === "en" ? "EN · " : "中文 · "}{label(entry.lang, entry.slug)}{entry.heading && " / " + entry.title}{entry.version && " · " + entry.version}</small>
                </span>
                <Asset name="next"/>
              </DocLink>
            ))}
          </div>
          {index === "failed" && <div className="empty">
            <p role="alert">{zh ? "暂时无法加载搜索结果。请检查网络连接后重试。" : "Couldn’t load search results. Check your connection and try again."}</p>
            <button type="button" className="button" onClick={() => open("search")}>{zh ? "重新加载" : "Try again"}</button>
          </div>}
          {ready && !results.length && <div className="empty" role="status">
            <h2>{zh ? "没有找到相关内容" : "No matching pages"}</h2>
            <p>{zh ? "试试更短的关键词，比如「回调地址」或「FastAPI」。" : "Try a shorter search, like “callback” or “FastAPI”."}</p>
            <div className="actions"><button className="button" onClick={() => open("menu")}>{zh ? "打开目录" : "Browse docs"}</button>
              <button className="button primary" onClick={() => { update(""); input.current?.focus(); }}>{zh ? "清空搜索" : "Clear search"}</button></div>
          </div>}
          <button type="button" className="close" onClick={close}>{zh ? "关闭搜索" : "Close search"}</button>
        </>}
      </div>
    </dialog>
  </header>;
}

export function CopyButton({ lang, query, page, value, action, icon = "code-copy" }: {
  lang: Lang; query?: string; page?: boolean; value?: string; action?: string; icon?: string;
}) {
  const zh = lang === "zh";
  const { release } = useVersion();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const link = query !== undefined;
  const text = state === "done" ? (zh ? "已复制" : "Copied") : state === "failed" ? (zh ? "请手动复制" : "Copy manually")
    : page ? (zh ? "复制页面链接" : "Copy page link") : link ? (zh ? "复制指南链接" : "Copy guide link") : action ?? (zh ? "复制代码" : "Copy code");
  useEffect(() => {
    if (state === "idle") return;
    const timer = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(timer);
  }, [state]);
  return <button type="button" className={link || page ? "link-copy" : "code-copy"} aria-label={text} aria-live="polite" title={text}
    id={link ? "route-link" : undefined} data-query={query} onClick={async (e) => {
      const code = e.currentTarget.closest("figure")?.querySelector("pre");
      let content = value ?? code?.textContent;
      if (link || page) {
        const address = new URL(location.origin + location.pathname);
        address.search = query ?? document.getElementById("route-link")?.dataset.query ?? "";
        address.searchParams.set("version", release);
        const front = document.querySelector<HTMLElement>("[data-front]")?.dataset.front;
        if (front) address.searchParams.set("frontend", front);
        const pkg = document.querySelector<HTMLElement>("[data-package]")?.dataset.package;
        if (pkg) address.searchParams.set("package", pkg);
        address.hash = link ? (address.searchParams.has("pair") ? "selected-guide" : "") : location.hash;
        content = address.href;
      }
      if (!content) return;
      try { await navigator.clipboard.writeText(content); setState("done"); }
      catch {
        if (link || page || value) window.prompt(zh ? "自动复制失败，请手动复制以下内容。" : "Couldn’t copy to the clipboard. Copy the text below.", content);
        else if (code) window.getSelection()?.selectAllChildren(code);
        setState("failed");
      }
    }}>
    {(link || page || action || state !== "idle") && text}
    {state === "done" ? <Check size={15}/> : link ? <Link size={15}/> : <Asset name={page ? "page-copy" : icon}/>}
  </button>;
}

export function MobileCrumb({ lang, path }: { lang: Lang; path: string }) {
  return <button className="mobile-crumb" onClick={() => document.querySelector<HTMLButtonElement>(".mobile-tools .menu-open")?.click()}>
    {lang === "zh" ? "开发文档" : "Documentation"}　/　{label(lang, path)}
  </button>;
}
