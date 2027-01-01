import {Examples,Frameworks} from "./projects";
import { EmbeddedGuide } from "./embedded-guide";
import type { MDXComponents } from "mdx/types";
import { readPage } from "@/lib/source";
import { operationMeta } from "@/lib/management";
import { label, languages, sections, url, type Lang } from "@/lib/navigation";
import { Asset } from "./asset";
import { CopyButton, MobileCrumb } from "./controls";
import { Outline } from "./outline";
import { DocLink, VersionPicker } from "./preferences";
import { Quickstart } from "./guides";
import { ManagementExample } from "./management-examples";
import { ManagementReference, OperationDirectory } from "./management-reference";
import { ComponentDemo, SessionExample, Commands, ReleaseNotes, AccessExample, Embedded } from "./reference";

const icons: Record<string, string> = {
  embedded: "panels", quickstarts: "book", sdk: "server", components: "panels", reference: "terminal",
  access: "shield", "self-host": "settings", identity: "fingerprint", troubleshooting: "link",
  verification: "shield", management: "terminal", "management/api": "book", "management/mcp": "terminal",
  "management/sdk": "server", "management/permissions": "shield",
};

export function Sidebar({ lang, path, mobile = false }: { lang: Lang; path: string; mobile?: boolean }) {
  function item(slug: string) {
    return <DocLink key={slug} href={url(lang, slug)} aria-current={path === slug ? "page" : undefined}>
      {mobile && <span className="tile"><Asset name={icons[slug] ?? "book"}/></span>}
      {slug.startsWith("management/api/") ? readPage(lang, slug).title : label(lang, slug)}{mobile && <Asset name="next"/>}
    </DocLink>;
  }
  const entries = (pages: string[]) => pages.flatMap(slug =>
    slug === "management/api" && path.startsWith("management/api/") ? [item(slug), item(path)] : [item(slug)]);
  return <nav className="sidebar" aria-label={lang === "zh" ? "文档目录" : "Documentation"}>
    {mobile ? path && <Outline lang={lang} mobile/> : <VersionPicker lang={lang}/>}
      {sections.map(section => <div key={section.en}>
        <strong>{section[lang]}</strong>{entries(section.pages)}
      </div>)}
  </nav>;
}

const components: Record<Lang, MDXComponents> = { zh: {}, en: {} };
for (const lang of languages) {
  components[lang] = {
    a: ({ href = "", ...props }) => {
      const [route, anchor] = href.split("#");
      const [path, query] = route.split("?");
      const to = href.startsWith("/") ? url(lang, path.slice(1)) + (query ? "?" + query : "") + (anchor ? "#" + anchor : "") : href;
      return <DocLink href={to} {...props}/>;
    },
    h2: ({ id, children }) => <h2 id={id} data-replaces={id === "frame-handoff" ? "embedded-required" : undefined}><a href={"#" + id}>{children}</a></h2>,
    h3: ({ id, children }) => <h3 id={id}><a href={"#" + id}>{children}</a></h3>,
    pre: props => <figure className="code">
      <figcaption>{(props as Record<string, string>)["data-language"] || "Code"}<CopyButton lang={lang}/></figcaption>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Horizontal code scrolling must work from the keyboard. */}
      <pre {...props} tabIndex={0}/>
    </figure>,
    // biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll wide tables.
    table: props => <section className="table-wrap" tabIndex={0} aria-label={lang === "zh" ? "表格" : "Table"}><table {...props}/></section>,
    Quickstart: () => <Quickstart lang={lang}/>,
    ManagementExample: ({ name }) => <ManagementExample lang={lang} name={name}/>,
    OperationDirectory: () => <OperationDirectory lang={lang}/>,
    PrivateConfig: ({ children }) => <div className="private-config">
      <Asset name="lock-keyhole"/><div>{children}</div>
    </div>,
    Embedded: ({ children, fallback }) => <Embedded lang={lang} fallback={fallback}>{children}</Embedded>,
    Examples:()=> <Examples lang={lang}/>, Frameworks:()=> <Frameworks lang={lang}/>,
    EmbeddedGuide: () => <EmbeddedGuide lang={lang}/>,
    ComponentDemo: () => <ComponentDemo lang={lang}/>,
    SessionExample: () => <SessionExample lang={lang}/>,
    AccessExample: () => <AccessExample lang={lang}/>,
    Commands: props => <Commands {...props} lang={lang}/>,
    ReleaseNotes: ({ children }) => <ReleaseNotes lang={lang}>{children}</ReleaseNotes>,
    Flow: ({ steps }) => <div className="flow">{steps.map(([title, desc, tone]: string[], i: number) =>
      <div key={title} className={tone}>{i > 0 && <Asset name="flow-arrow"/>}<strong>{title}</strong>{desc}</div>)}</div>,
    Notice: ({ children, caution }) => <div className={caution ? "callout warn" : "callout"}>
      <Asset name={caution ? "caution" : "info"}/><div>{children}</div>
    </div>,
  };
}

const pager: Record<string, [string | null, string | null]> = {
  examples:["embedded","identity"], protect:["access","verification"], frameworks:["quickstarts","sdk"],
  quickstarts: ["", "frameworks"], sdk: ["frameworks", "embedded"], embedded:["sdk","examples"], components: ["verification", "reference"],
  reference: ["components", "oidc"], oidc: ["reference", "troubleshooting"],
  identity: ["examples", "access"], access: ["identity", "protect"], troubleshooting: ["oidc", "self-host"],
  "self-host": ["troubleshooting", "manage"], releases: ["manage", "quickstarts"],
  start: ["", "quickstarts"], manage: ["self-host", "releases"],
  verification: ["protect", "components"],
  management: [null, "management/api"], "management/api": ["management", "management/mcp"],
  "management/mcp": ["management/api", null], "management/sdk": ["management/api", "management/permissions"],
  "management/permissions": ["management/sdk", "management/api"],
};

export function Article({ lang, path }: { lang: Lang; path: string }) {
  const page = readPage(lang, path);
  const { title, description, operation } = page;
  const zh = lang === "zh";
  const [prev, next] = pager[operation ? "management/api" : path];
  const management = path === "management" || path.startsWith("management/");
  const topic = operation ? operationMeta(lang, operation).group
    : path === "management" ? label(lang, "quickstarts")
    : path === "management/mcp" ? (zh ? "工具" : "Tools") : label(lang, path);
  return <div className={operation ? "reading container api-reading" : "reading container"}>
    <div className="rail">
      <Sidebar lang={lang} path={path}/>
      {operation && <CopyButton page lang={lang}/>}
    </div>
    <main id="main" className={"article " + (management ? "management" : path)}>
      <div className="article-nav">
        {management ? <div className="crumb">
          <DocLink href={url(lang, "management")}>{zh ? "管理与自动化" : "Management and automation"}</DocLink> / {topic}
        </div> : <div className="crumb">
          <DocLink href={url(lang)}>{zh ? "文档" : "Docs"}</DocLink><Asset name="chevron"/>{topic}
        </div>}
        <MobileCrumb lang={lang} path={path}/>
        {operation && <DocLink href={url(lang, "management/permissions") + "#scopes"}>{zh ? "全部接口" : "All endpoints"}<Asset name="right"/></DocLink>}
      </div>
      {path !== "quickstarts" && path !== "components" && <><h1>{title}</h1>{operation && <p className="intro">{description}</p>}</>}
      <div className="prose">
        {operation ? <ManagementReference lang={lang} operation={operation}/> : <page.body components={components[lang]}/>}
      </div>
      <nav className="pager" aria-label={zh ? "相邻文章" : "More guides"}>
        {prev !== null && <DocLink href={url(lang, prev)}>
          {prev === "management" ? (zh ? "管理 API 快速开始" : "Management API quickstart") :
            prev ? label(lang, prev) : zh ? "文档首页" : "Docs home"}
          {!management && <Asset name="left"/>}
        </DocLink>}
        {next && <DocLink className="next-article" href={url(lang, next)}>{label(lang, next)}<Asset name="right"/></DocLink>}
      </nav>
    </main>
    <Outline lang={lang}/>
  </div>;
}
