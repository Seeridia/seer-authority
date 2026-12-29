"use client";

import { useState } from "react";
import { Terminal } from "lucide-react";
import { pythonInstall } from "@/lib/examples";
import { label, prefix, url, type Lang } from "@/lib/navigation";
import contracts from "@/lib/sdk-contract.json";
import { Asset } from "./asset";
import { CopyButton } from "./controls";
import { DocLink, useVersion, VersionPicker } from "./preferences";
import { SignInDemo } from "./sign-in-demo";

const stacks = [
  [["React","react","react-express"],["Vue","vuedotjs","vue-express"],["Svelte","svelte","svelte-fastify"],["Next.js","nextdotjs","react-next"],["Nuxt","nuxtdotjs","vue-nuxt"]],
  [["Express","express","react-express"],["FastAPI","fastapi","react-fastapi"],["Fastify","fastify","svelte-fastify"],["Hono","hono","browser-hono"]],
];

export function Home({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const {release} = useVersion();
  const api = contracts[release];
  const [python, setPython] = useState(false);
  const guide = url(lang,"quickstarts")+"?pair=react-"+(python ? "fastapi" : "express")+(api.embedded ? "&mode=embedded" : "");
  const install = "npm install @seeridia/authority@"+release+" @seeridia/authority-react@"+release+"\n"+
    (python ? pythonInstall(release) : "npm install @seeridia/authority-server@"+release+" express@5");
  const snippet = [
    'import { SignInButton } from "@seeridia/authority-react"',
    'import "@seeridia/authority/style.css"',
    ...(api.brand ? ['import "@seeridia/authority/brand/button.css"'] : []),
    '', 'export function Login() {',
    '  return <SignInButton locale="'+(zh ? 'zh-CN' : 'en')+'" mode="'+(api.embedded ? 'embedded' : 'popup')+'" />',
    '}',
  ].join("\n");
  const routes = [
    ["identity","fingerprint",label(lang,"identity"),zh ? "注册和关联账户" : "Create or link an account"],
    ["access","shield",label(lang,"access"),zh ? "设置谁可以访问应用" : "Choose who can access the app"],
    [api.embedded?"embedded":"components","panels",api.embedded ? (zh ? "同页登录" : "Embedded sign-in") : label(lang,"components"),zh ? (api.embedded?"在当前页面完成登录":"预览登录组件") : "Preview the sign-in controls"],
    ["self-host","server",label(lang,"self-host"),zh ? "部署和升级 SEER" : "Deploy and upgrade SEER"],
  ];
  return <main id="main" className="home">
    <div className="home-row">
      <h1>{zh ? "为网站添加登录" : "Add sign-in to your site"}</h1>
      <div className="actions"><DocLink className="button primary" href={guide}>{label(lang,"quickstarts")}<Asset name="primary-arrow"/></DocLink>
      <DocLink className="button" href={url(lang,"examples")}>{zh ? "项目示例" : "Examples"}</DocLink></div>
    </div>
    <div className="home-row"><div className="tabs">
      <button aria-pressed={!python} onClick={()=>setPython(false)}>React + Express</button>
      <button aria-pressed={python} onClick={()=>setPython(true)}>React + FastAPI</button>
      <DocLink href={url(lang,"frameworks")}>{zh ? "其他框架" : "More frameworks"}</DocLink>
    </div><VersionPicker lang={lang}/></div>
    <div className="playground">
      <div className="home-code">
        {[[zh ? "终端":"Terminal",install],["Login.jsx",snippet]].map(([name,value],index)=>
          <figure className="code" key={name}><figcaption>{!index && <Terminal size={17}/>}{name}<CopyButton lang={lang} action={zh ? (index ? "复制代码" : "复制命令") : (index ? "Copy code" : "Copy commands")}/></figcaption>
          <pre tabIndex={0}><code>{index ? value.split(/("[^"]*"|\b(?:import|from|export|function|return|SignInButton)\b)/).map((part,i)=> i%2 ?
            <span key={i} className={part.startsWith('"')?"literal":part==="SignInButton"?"component":"import"}>{part}</span> : part) : value}</code></pre></figure>)}
      </div>
      {api.embedded ? <SignInDemo lang={lang}/> : <section className="demo-stage"><div className="demo-panel">
        <h2>SDK {release}</h2><p>{zh ? "此版本支持弹窗和整页登录。要预览同页登录，请切换到 SDK 0.2.0 或更高版本。" : "This version supports popup and redirect sign-in. Choose SDK 0.2.0 or later to preview embedded sign-in."}</p>
        <DocLink className="button primary" href={guide}>{label(lang,"quickstarts")}<Asset name="primary-arrow"/></DocLink>
      </div></section>}
    </div>
    <h2>{zh ? "开发指南" : "Guides"}</h2>
    <div className="routes">{routes.map(([slug,icon,title,desc])=><DocLink key={slug} href={url(lang,slug)}>
      <Asset name={icon}/><h3>{title}</h3><p>{desc}</p></DocLink>)}</div>
    <div className="resources">
      <section>
        <div><h2>{zh ? "选择框架" : "Frameworks"}</h2><DocLink href={url(lang,"sdk")}>{zh ? "全部 SDK" : "All SDKs"}<Asset name="card-arrow"/></DocLink></div>
        {stacks.map((row,i)=><div key={i} className="actions">{row.map(([name,icon,pair]) =>
          <DocLink key={name} href={["React","Vue","Svelte"].includes(name)?url(lang,"components")+"?frontend="+name.toLowerCase():url(lang,"quickstarts")+"?pair="+pair}><img src={prefix+"/frameworks/"+icon+".svg"} width="18" height="18" alt=""/>{name}</DocLink>)}</div>)}
      </section>
      <section><h2>{zh ? "常用任务" : "Common tasks"}</h2>
        {[
          ["reference", "", "GET   /auth/session"],
          ["management", "", zh ? "管理 API 快速开始" : "Management API quickstart"],
          ["management/mcp","",label(lang,"management/mcp")],
          ["troubleshooting","#callback",zh ? "排查回调地址不匹配" : "Fix a callback URL mismatch"],
          ["components",api.brand?"#brand":"",zh ? "查看品牌资源" : "Brand assets"],
          ["components",api.embedded?"#embedded":"",zh ? "检查接入配置" : "Check your configuration"],
        ].map(([slug,hash,title])=><DocLink key={title} href={url(lang,slug)+hash}>{title}<Asset name="right"/></DocLink>)}
      </section>
    </div>
  </main>;
}
