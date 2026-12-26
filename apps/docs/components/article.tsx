import { ArrowLeft, ArrowRight, ChevronRight } from "lucide-react";
import type { MDXComponents } from "mdx/types";
import type { ReactNode } from "react";
import { readPage } from "@/lib/source";
import { sections, url, type Lang, type NavPage } from "@/lib/navigation";
import { icons } from "./home";
import { CopyButton } from "./controls";
import { Quickstart, ComponentDemo } from "./guides";

export function Sidebar({ lang, path, pages }: { lang: Lang; path: string; pages: NavPage[] }) {
  return <nav className="sidebar" aria-label={lang === "zh" ? "文档目录" : "Documentation"}>
    {sections.map((section) => <div key={section.en}>
      <strong>{section[lang]}</strong>
      {section.pages.map((slug) => {
        const Icon = icons[slug as keyof typeof icons];
        return <a key={slug} href={url(lang, slug)} aria-current={path === slug ? "page" : undefined}>
          <Icon size={17}/>{pages.find((p) => p.slug === slug)?.title}
        </a>;
      })}
    </div>)}
  </nav>;
}

function components(lang: Lang): MDXComponents {
  return {
    a: ({ href = "", ...props }) => <a href={href.startsWith("/") ? url(lang, href.slice(1)) : href} {...props}/>,
    h2: ({ id, children }) => <h2 id={id}><a href={"#" + id}>{children}</a></h2>,
    pre: (props) => <figure className="code">
      <figcaption>{(props as Record<string, string>)["data-language"] || "Code"}<CopyButton lang={lang}/></figcaption>
      <pre {...props} tabIndex={0}/>
    </figure>,
    table: (props) => <div className="table-wrap" tabIndex={0} role="region" aria-label={lang === "zh" ? "表格" : "Table"}><table {...props}/></div>,
    Quickstart: () => <Quickstart lang={lang}/>,
    ComponentDemo: () => <ComponentDemo lang={lang}/>,
  };
}

export function Article({ lang, path, pages, sidebar }: { lang: Lang; path: string; pages: NavPage[]; sidebar: ReactNode }) {
  const { title, description, toc, body: Body } = readPage(lang, path);
  const zh = lang === "zh";
  const index = pages.findIndex((p) => p.slug === path);
  const prev = pages[index - 1];
  const next = pages[index + 1];
  return <div className="reading container">
    <div className="rail">{sidebar}</div>
    <main id="main" className="article">
      <div className="crumb">
        <a href={url(lang)}>{zh ? "文档" : "Docs"}</a>
        <ChevronRight size={14}/>{sections.find((s) => s.pages.includes(path))?.[lang]}
      </div>
      <h1>{title}</h1>
      <p className="intro">{description}</p>
      <div className="prose">
        <Body components={components(lang)}/>
      </div>
      <nav className="pager" aria-label={zh ? "相邻文章" : "More guides"}>
        {prev && <a href={url(lang, prev.slug)}><ArrowLeft size={16}/>{prev.title}</a>}
        {next && <a href={url(lang, next.slug)}>{next.title}<ArrowRight size={16}/></a>}
      </nav>
    </main>
    <aside className="toc">
      {toc.length > 0 && <strong>{zh ? "本页内容" : "On this page"}</strong>}
      {toc.filter((h) => h.depth === 2).map((h) => <a key={h.url} href={h.url}>{h.title}</a>)}
    </aside>
  </div>;
}
