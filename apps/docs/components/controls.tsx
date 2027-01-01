"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, Link, X, Settings2 } from "lucide-react";
import { label, prefix, sdk, url, type Lang, type SearchItem } from "@/lib/navigation";
import { Asset, Brand } from "./asset";
import { DocLink, pageAddress, savePreference, useVersion, VersionPicker } from "./preferences";

const placeholders = Array.from({ length: 9 }, (_, index) => "placeholder-" + index);

function match(items: SearchItem[], query: string, lang: Lang, release: string) {
  const terms = query.trim().toLowerCase().split(/\s+/);
  const ranked = items.flatMap((entry) => {
    const version = entry.version;
    if (version && version !== release && !terms.some(t => t.includes(version))) return [];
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

export function Controls({ lang, path, children, anchors }: { lang: Lang; path: string; children: ReactNode; anchors: Record<string, string> }) {
  const zh = lang === "zh";
  const { release, filters } = useVersion();
  const target = zh ? "en" : "zh";
  const dialog = useRef<HTMLDialogElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const opener = useRef<HTMLElement | null>(null);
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
  const consoleLink = controller ? <a className="console-link" href={controller}>{zh ? "控制台" : "Console"}<Asset name="external"/></a>
    : <DocLink className="console-link" href={url(lang, "manage")}>{zh ? "应用管理" : "Administration"}<Asset name="external"/></DocLink>;
  const language = <DocLink className="language" href={url(target, path)} hrefLang={target} lang={target} aria-label={zh ? "English" : "中文"}
    onClick={e => {
      const address = pageAddress(release, filters);
      e.currentTarget.search = address.search;
      const id = address.hash.slice(1);
      try {
        const heading = decodeURIComponent(id);
        e.currentTarget.hash = Object.hasOwn(anchors, heading) ? anchors[heading] : heading;
      } catch { e.currentTarget.hash = ""; }
    }}>{zh ? "EN" : "中文"}</DocLink>;

  function open(next: typeof panel, trigger?: HTMLElement) {
    setPanel(next);
    if (next === "search") setActive(0);
    if (!dialog.current?.open) {
      opener.current = trigger ?? (document.activeElement instanceof HTMLElement ? document.activeElement : null);
      dialog.current?.showModal();
    }
    requestAnimationFrame(() => {
      dialog.current?.scrollTo(0, 0);
      if (!dialog.current?.open) return;
      if (next !== "search") dialog.current.querySelector<HTMLButtonElement>(".close")?.focus({ preventScroll: true });
      else {
        document.getElementById("results")?.scrollTo(0, 0);
        input.current?.focus({ preventScroll: true });
        input.current?.select();
      }
    });
    if (next !== "search" || ready || pending) return;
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
      if (event.defaultPrevented || event.isComposing || event.repeat || (!dialog.current?.open && document.querySelector("dialog[open]"))) return;
      const slash = event.key === "/" && !event.altKey && !event.ctrlKey && !event.metaKey &&
        !dialog.current?.open && !(event.target instanceof HTMLElement && event.target.closest("input, select, textarea, [contenteditable]"));
      if (slash || ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k")) {
        event.preventDefault();
        if (dialog.current?.open && panel === "search") close();
        else open("search");
      }
    }
    document.addEventListener("keydown", keydown);
    setShortcuts("/ Control+k Meta+k");
    return () => document.removeEventListener("keydown", keydown);
  });
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const resize = () => dialog.current?.style.setProperty("--viewport", viewport.height + "px");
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
  const settingsButton=<button className="symbol" type="button" aria-label={settings} onClick={e => open("settings", e.currentTarget)}><Settings2 size={18}/></button>;
  const buttons = <>
    <button type="button" className="symbol" aria-label={search} aria-keyshortcuts={shortcuts} disabled={!shortcuts} onClick={e => open("search", e.currentTarget)}><Asset name="search"/></button>
    <button type="button" className="symbol menu-open" aria-label={zh ? "打开导航" : "Open navigation"} onClick={e => open("menu", e.isTrusted ? e.currentTarget : undefined)}><Asset name="menu"/></button>
  </>;
  return <header>
    <nav className="header-inner container" aria-label={zh ? "主导航" : "Main"}>
      <DocLink href={url(lang)}><Brand/></DocLink>
      <span className="slash">/</span><DocLink className="docs-link" href={url(lang)}>{zh ? "文档" : "Docs"}</DocLink>
      <button type="button" className="search-button" aria-label={search} aria-keyshortcuts={shortcuts} disabled={!shortcuts} onClick={e => open("search", e.currentTarget)}>
        <Asset name="search"/>{search}<kbd>/</kbd>
      </button>
      <div className="tools">
        {path && <DocLink className="framework-link" href={url(lang, "frameworks")}>{label(lang, "frameworks")}</DocLink>}
        <DocLink href={url(lang, "sdk")}>SDK</DocLink>{consoleLink}
        {settingsButton}<ThemeToggle lang={lang}/>
        <a className="symbol" aria-label="GitHub" href={sdk}><Asset name="github"/></a>
        {language}
      </div>
      <div className="mobile-tools">{buttons}</div>
    </nav>
    <dialog onKeyDown={event => {
      if (event.key === "Escape" && !event.defaultPrevented && !event.nativeEvent.isComposing) {
        event.preventDefault();
        close();
      }
    }} onClose={() => {
      opener.current?.focus({ preventScroll: true });
      opener.current = null;
    }} ref={dialog} className={panel + "-dialog"} aria-label={panel === "settings"?settings:panel === "menu" ? menu : search}
      onClick={e => {
        if (e.target === dialog.current || (e.target as Element).closest("a")) close();
      }}>
      <div className="dialog-body">
        {panel === "search" && <div className="mobile-bar">
          <strong>{search}</strong>
          <button className="symbol" type="button" aria-label={zh ? "关闭" : "Close"} onClick={close}><X size={19}/></button>
        </div>}
        {panel === "settings" ? <div className="reading-options">
          <div><h2>{settings}</h2><button type="button" className="symbol close" onClick={close} aria-label={zh?"关闭":"Close"}><X size={18}/></button></div>
          <div>{zh?"外观":"Appearance"}<ThemeToggle lang={lang} text/></div>
          <div>{zh?"语言":"Language"}{language}</div>
          <div><VersionPicker lang={lang}/></div>
          <DocLink href={url(lang,"releases")}>{zh?"查看更新日志":"View changelog"}</DocLink>
        </div> : panel === "menu" ? <>
          <div className="menu-title"><h2>{zh ? "目录" : "Contents"}</h2>
            <button type="button" className="symbol close" onClick={close} aria-label={zh ? "关闭" : "Close"}><X size={19}/></button>
          </div>
          <div className="menu-tools">
            <VersionPicker lang={lang}/><ThemeToggle lang={lang} text/>{language}
            <button type="button" aria-label={search} onClick={() => open("search")}><Asset name="search"/>{search}</button>
          </div>
          {children}
          <div className="menu-tools">{settingsButton}{consoleLink}<a href={sdk}>GitHub</a></div>
        </> : <>
          <div className="search-input">
            <Asset name="search"/>
            <input ref={input} aria-label={search} placeholder={zh ? "搜索标题、包名或错误码" : "Title, package name or error code"}
              role="combobox" aria-expanded="true" aria-controls="results" aria-autocomplete="list"
              aria-activedescendant={results.length ? "result-" + active : undefined}
              value={query} onChange={e => update(e.target.value)}
              onKeyDown={e => {
                if (!results.length || e.nativeEvent.isComposing) return;
                if (e.key === "Enter") {
                  e.preventDefault();
                  document.getElementById("result-" + active)?.click();
                  return;
                }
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
            {pending && placeholders.map(key => (
              <div key={key} className="result-placeholder" aria-hidden="true" inert>
                <span className="tile"/>
                <div><span/><small/></div>
              </div>
            ))}
            {results.map(({ entry }, i) => (
              <DocLink id={"result-" + i} key={[entry.lang, entry.slug, entry.query, entry.id, entry.heading].join("/")} role="option" aria-selected={i === active} tabIndex={-1}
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
            <div className="actions"><button type="button" className="button" onClick={() => open("menu")}>{zh ? "打开目录" : "Browse docs"}</button>
              <button type="button" className="button primary" onClick={() => { update(""); input.current?.focus(); }}>{zh ? "清空搜索" : "Clear search"}</button></div>
          </div>}
          <div className="search-footer">
            <button type="button" className="close" onClick={close}>{zh ? "关闭搜索" : "Close search"}</button>
            <small className="wide"><kbd>↑ ↓</kbd> {zh ? "选择" : "Select"}　<kbd>Enter</kbd> {zh ? "打开" : "Open"}　<kbd>Esc</kbd> {zh ? "返回" : "Back"}</small>
          </div>
        </>}
      </div>
    </dialog>
  </header>;
}

export function CopyButton({ lang, query, page, value, action, icon = "code-copy" }: {
  lang: Lang; query?: string; page?: boolean; value?: string; action?: string; icon?: string;
}) {
  const zh = lang === "zh";
  const { release, filters } = useVersion();
  const [state, setState] = useState<"idle" | "done" | "failed">("idle");
  const [manual, setManual] = useState("");
  const fallback = useRef<HTMLTextAreaElement>(null);
  useEffect(() => {
    if (manual) {
      fallback.current?.focus({ preventScroll: true });
      fallback.current?.select();
    }
  }, [manual]);
  const link = query !== undefined;
  const text = state === "done" ? (zh ? "已复制" : "Copied") : state === "failed" ? (zh ? "请手动复制" : "Copy manually")
    : page ? (zh ? "复制页面链接" : "Copy page link") : link ? (zh ? "复制指南链接" : "Copy guide link") : action ?? (zh ? "复制代码" : "Copy code");
  useEffect(() => {
    if (state !== "done") return;
    const timer = setTimeout(() => setState("idle"), 1600);
    return () => clearTimeout(timer);
  }, [state]);
  return <><button type="button" className={link || page ? "link-copy" : "code-copy"} aria-label={text} aria-live="polite" title={text}
    id={link ? "route-link" : undefined} data-query={query} onClick={async (e) => {
      const code = e.currentTarget.closest("figure")?.querySelector("pre");
      let content = value ?? code?.textContent;
      if (link || page) content = pageAddress(release, filters, query).href;
      if (!content) return;
      setManual("");
      try { await navigator.clipboard.writeText(content); setState("done"); }
      catch {
        if (code) {
          code.focus({ preventScroll: true });
          window.getSelection()?.selectAllChildren(code);
        } else setManual(content);
        setState("failed");
      }
    }}>
    {(link || page || action || state !== "idle") && text}
    {state === "done" ? <Check size={15}/> : link ? <Link size={15}/> : <Asset name={page ? "page-copy" : icon}/>}
  </button>
    {manual && <textarea ref={fallback} className="manual-copy" readOnly rows={2} value={manual} aria-label={text}
      onFocus={e => e.currentTarget.select()} onClick={e => e.currentTarget.select()}/>}
  </>;
}

export function MobileCrumb({ lang, path }: { lang: Lang; path: string }) {
  return <button type="button" className="mobile-crumb" onClick={() => document.querySelector<HTMLButtonElement>(".mobile-tools .menu-open")?.click()}>
    {lang === "zh" ? "开发文档" : "Documentation"}　/　{label(lang, path)}
  </button>;
}
