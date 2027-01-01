"use client";

import type { ReactNode } from "react";
import { Terminal } from "lucide-react";
import { frontend, install, matrix, pythonInstall, type Pair } from "@/lib/examples";
import { label, prefix, url, type Lang } from "@/lib/navigation";
import contracts from "@/lib/sdk-contract.json";
import { Asset } from "./asset";
import { CopyButton } from "./controls";
import { DocLink, useVersion, VersionPicker } from "./preferences";
import { SignInDemo } from "./sign-in-demo";
import { guideParams, pairId, selectedPair } from "@/lib/reading";
import { EmbeddedNotice, StackTabs } from "./stack-tabs";

const stacks = [
  [["React","react","react-express"],["Vue","vuedotjs","vue-express"],["Svelte","svelte","svelte-fastify"],["Next.js","nextdotjs","react-next"],["Nuxt","nuxtdotjs","vue-nuxt"]],
  [["Express","express","react-express"],["FastAPI","fastapi","react-fastapi"],["Fastify","fastify","svelte-fastify"],["Hono","hono","browser-hono"]],
];

function homeExample(pair: Pair, lang: Lang, release: keyof typeof contracts) {
  if (pair.front !== "react" || pair.back === "next") return frontend(pair.front, lang, pair.back, release, "embedded");
  const api = contracts[release];
  return ["Login.jsx", `import { SignInButton } from "@seeridia/authority-react"
import "@seeridia/authority/style.css"${api.brand ? '\nimport "@seeridia/authority/brand/button.css"' : ""}

export function Login() {
  return <SignInButton locale="${lang === "zh" ? "zh-CN" : "en"}" mode="${api.embedded ? "embedded" : "popup"}" />
}`];
}

function highlight(source: string) {
  const result: ReactNode[] = [];
  let start = 0;
  for (const token of source.matchAll(/"[^"\n]*"|'[^'\n]*'|\b(?:import|from|export|function|return|SignInButton)\b/g)) {
    const value = token[0];
    const color = /^["']/.test(value) ? "literal" : value === "SignInButton" ? "component" : "import";
    result.push(source.slice(start, token.index), <span key={token.index} className={color}>{value}</span>);
    start = token.index + value.length;
  }
  return [...result, source.slice(start)];
}

export function Home({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release, filters } = useVersion();
  const api = contracts[release];
  const pair = selectedPair(filters) ?? matrix[0];
  function stackLink(name: string, fallback: string) {
    const front = name.toLowerCase();
    const component = ["react", "vue", "svelte"].includes(front);
    const match = matrix.find(row => row.status !== "protocol" &&
      (component ? row.front === front && row.back === pair.back : row.back === front && row.front === pair.front));
    const params = guideParams({ ...filters, frontend: "", backend: "", status: "", pair: match ? pairId(match) : fallback }, release);
    if (component) params.set("frontend", front);
    return url(lang, component ? "components" : "quickstarts") + "?" + params;
  }
  const guide = url(lang, "quickstarts") + "?" + guideParams({ ...filters, mode: "embedded" }, release);
  const command = install(pair, filters.packages, filters.access === "enhanced", release) +
    (pair.back === "fastapi" ? "\n" + pythonInstall(release) : "");
  const [filename, snippet] = homeExample(pair, lang, release);
  const routes = [
    ["identity","fingerprint",label(lang,"identity"),zh ? "注册和关联账户" : "Create or link an account"],
    ["access","shield",label(lang,"access"),zh ? "设置谁可以访问应用" : "Choose who can access the app"],
    [api.embedded?"embedded":"components","panels",api.embedded ? (zh ? "同页登录" : "Embedded sign-in") : label(lang,"components"),zh ? (api.embedded?"在当前页面完成登录":"预览登录组件") : "Preview the sign-in controls"],
    ["self-host","server",label(lang,"self-host"),zh ? "部署和升级 SEER" : "Deploy and upgrade SEER"],
  ];
  return <main id="main" className="home container">
    <section className="home-start">
    <div className="home-row">
      <h1>{zh ? "为网站添加登录" : "Add sign-in to your site"}</h1>
      <div className="actions"><DocLink className="button primary" href={guide}>{label(lang,"quickstarts")}<Asset name="primary-arrow"/></DocLink>
      <DocLink className="button" href={url(lang,"examples")}>{zh ? "项目示例" : "Examples"}</DocLink></div>
    </div>
    <div className="home-row"><StackTabs lang={lang}/><VersionPicker lang={lang}/></div>
    {pair.status === "protocol" ? <div className="notice">
      {zh ? "该组合仅有协议参考。请选择有接入教程的组合。" : "This pair has a protocol reference only. Choose a pair with a guide."}
      <DocLink href={url(lang, "frameworks")}>{label(lang,"frameworks")}</DocLink>
    </div> : <div className="playground">
      <div className="home-code">
        {[[zh ? "终端":"Terminal",command],[filename,snippet]].map(([name,value],index)=>
          <figure className="code" key={name}><figcaption>{!index && <Terminal size={17}/>}{name}<CopyButton lang={lang} action={zh ? (index ? "复制代码" : "复制命令") : (index ? "Copy code" : "Copy commands")}/></figcaption>
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Horizontal code scrolling must work from the keyboard. */}
          <pre tabIndex={0}><code>{index ? highlight(value) : value}</code></pre></figure>)}
      </div>
      {api.embedded ? <SignInDemo lang={lang}/> : <section className="demo-stage"><div className="demo-panel">
        <h2>SDK {release}</h2><EmbeddedNotice lang={lang}/>
        <DocLink className="button primary" href={guide}>{label(lang,"quickstarts")}<Asset name="primary-arrow"/></DocLink>
      </div></section>}
    </div>}
    </section>
    <h2>{zh ? "开发指南" : "Guides"}</h2>
    <div className="routes">{routes.map(([slug,icon,title,desc])=><DocLink key={slug} href={url(lang,slug)}>
      <span className="route-icon"><Asset name={icon}/></span><h3>{title}</h3><p>{desc}</p></DocLink>)}</div>
    <div className="resources">
      <section>
        <div><h2>{zh ? "选择框架" : "Frameworks"}</h2><DocLink href={url(lang,"sdk")}>{zh ? "全部 SDK" : "All SDKs"}<Asset name="card-arrow"/></DocLink></div>
        {stacks.map(row=><div key={row[0][0]} className="actions">{row.map(([name,icon,fallback]) =>
          <DocLink key={name} href={stackLink(name, fallback)}><img src={prefix+"/frameworks/"+icon+".svg"} width="18" height="18" alt=""/>{name}</DocLink>)}</div>)}
      </section>
      <section><h2>{zh ? "常用任务" : "Common tasks"}</h2>
        {[
          ["reference", "#request", "GET /auth/session"],
          ["management", "", zh ? "管理 API 快速开始" : "Management API quickstart"],
          ["management/mcp","",label(lang,"management/mcp")],
          ["troubleshooting","#callback",zh ? "排查回调地址不匹配" : "Fix a callback URL mismatch"],
          ["components",api.brand?"#brand":"",zh ? "查看品牌资源" : "Brand assets"],
          ["manage","#check-setup",zh ? "检查接入配置" : "Check your configuration"],
          ["manage","#first-admin-id",zh ? "获取首位管理员 ID" : "Find the first administrator ID"],
        ].map(([slug,hash,title])=><DocLink key={title} href={url(lang,slug)+hash}>{title}<Asset name="right"/></DocLink>)}
      </section>
    </div>
  </main>;
}
