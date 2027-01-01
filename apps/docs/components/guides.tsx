"use client";

import { ArrowRight, RotateCcw } from "lucide-react";
import contracts from "@/lib/sdk-contract.json";
import { sdk, url, type Lang } from "@/lib/navigation";
import {
  backend, backends, defaultPackageSource, embeddedRequirement, frontend, frontends, install,
  packageSources, pythonInstall, tested, type Pair,
} from "@/lib/examples";
import { Asset } from "./asset";
import { DocLink, useVersion } from "./preferences";
import { guideParams, matches, pairId as key, selectedPair, type Filters } from "@/lib/reading";
import { StackTabs, EmbeddedNotice } from "./stack-tabs";
import { CopyButton, ThemeToggle } from "./controls";
import { Code } from "./code";

export function Quickstart({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release, filters, change, reset } = useVersion();
  const rows = matches(filters);
  const pair = selectedPair(filters);
  const embedded = filters.mode === "embedded" && contracts[release].embedded;
  const statuses = {
    preview: zh ? "有接入教程" : "Integration guides",
    lab: zh ? "本地身份中心联调" : "Local issuer demo",
    build: zh ? "生产构建双用户测试" : "Two-user build test",
    simulated: zh ? "模拟登录" : "Simulated login",
    anonymous: zh ? "仅验证匿名访问" : "Anonymous checks only",
    protocol: zh ? "仅协议参考" : "Protocol only",
  };
  const labels = [
    ["frontend", zh ? "前端" : "Frontend", frontends],
    ["backend", zh ? "后端" : "Backend", backends],
    ["status", zh ? "状态" : "Status", statuses],
  ] as const;
  const front = pair && frontends[pair.front];
  const back = pair && backends[pair.back].split(" ")[0];
  return <>
    <div className="guide-heading">
    <h1>
      <span className="wide">{!pair ? (zh ? "选择技术栈" : "Choose a stack") :
        zh ? `使用 ${front} 与 ${back}${embedded ? " 实现同页登录" : " 登录"}` :
          `${embedded ? "Embedded sign-in" : "Sign in"} with ${front} and ${back}`}</span>
      <span className="narrow">{zh ? "接入 SEER 登录" : "Add SEER sign-in"}</span>
    </h1>
    <p className="intro narrow">{pair ? front + " + " + back : "SDK " + release}
      {pair && pair.status !== "protocol" && ["express", "fastapi"].includes(pair.back) &&
        <a href="#matrix">{zh ? "其他框架" : "Other stacks"}</a>}
    </p>
    <StackTabs lang={lang} matrixLink/>
    </div>
    {!contracts[release].embedded && <EmbeddedNotice lang={lang}/>}
    {!pair ? <p className="notice">{zh ? "没有匹配的组合。请调整筛选条件，或查看" : "No listed combinations match. Change a filter or see the "}<DocLink href={url(lang, "oidc")}>{zh ? "标准 OIDC 接入指南" : "standard OIDC guide"}</DocLink>{zh ? '。' : '.'}</p> :
      <section key={key(pair)} id="selected-guide"
        data-replaces={pair.status === "protocol" ? "install configure environment server button verify options" : undefined}>
        <h3 className="pair-title">{frontends[pair.front]} + {backends[pair.back]}</h3>
        {pair.status !== "protocol" ? <Steps pair={pair} lang={lang} filters={filters} change={change}/> :
          <p>{zh ? "两个适配器都使用 HTTP v1，但尚未联测，暂无安装教程。请查看" : "These HTTP v1 adapters haven’t been tested together, so there’s no installation guide. See the "}
            <DocLink href={url(lang, "reference")}>{zh ? "站内协议" : "site protocol"}</DocLink>{zh ? "，或改选有教程的组合。" : " or choose a pair with a guide."}</p>}
      </section>}

    <div className="picker" id="matrix"
      data-replaces={!pair ? "selected-guide install configure environment server button verify options" : undefined}
      data-section={zh ? "其他框架" : "Other stacks"}>
      <div className="picker-head">
        <strong>{zh ? "互操作矩阵" : "Interoperability"}</strong>
        <button type="button" onClick={reset}><RotateCcw size={14}/>{zh ? "重置筛选和接入选项" : "Reset filters and options"}</button>
      </div>
      <div className="fields">
        {labels.map(([name, label, options]) => <label key={name}>{label}
          <select value={filters[name]} onChange={(e) => change({ [name]: e.target.value })}>
            <option value="">{name === "status" ? (zh ? "全部收录组合" : "All listed pairs") : (zh ? "全部" : "All")}</option>
            {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>)}
      </div>
      <fieldset className="pairs" aria-label={zh ? "选择组合" : "Select a pair"}>
        {rows.map((p) => <button type="button" key={key(p)} aria-pressed={p === pair}
          onClick={() => {
            change({ pair: key(p) });
            const address = new URL(location.href);
            address.hash = "selected-guide";
            history.replaceState(history.state, "", address);
            requestAnimationFrame(() => document.getElementById("selected-guide")?.scrollIntoView());
          }}>
          <span>{frontends[p.front]} <ArrowRight size={13}/> {backends[p.back]}</span>
          <small>{statuses[p.status]}</small>
        </button>)}
      </fieldset>
      <div className="picker-bottom">
        <span role="status">{zh ? `匹配 ${rows.length} 个组合` : `Matching pairs (${rows.length})`}</span>
        <CopyButton lang={lang} query={"?" + guideParams(filters, release)}/>
      </div>
    </div>

    <DocLink href={url(lang, "sdk")}>{zh ? "查看全部 SDK" : "Explore all SDKs"} <Asset name="right"/></DocLink>
  </>;
}

function Evidence({ pair, lang }: { pair: Pair; lang: Lang }) {
  const zh = lang === "zh";
  const python = pair.back === "fastapi";
  const example = pair.status === "build" ? pair.back : pair.front === "browser" ? "html" : pair.front;
  const version = "0.1.0";
  const tree = sdk + "/tree/v" + version;
  const summary = {
    lab: zh ? "Blog 和 Notes 已在本机通过真实中心联调。上方 Node.js 示例另用通用适配器，仅测了匿名访问。" :
      "Blog and Notes passed against a real local Authority instance. The generic Node.js adapter below was checked for anonymous access only.",
    build: zh ? "SDK 的生产构建已验证双用户会话隔离，登录使用模拟身份中心。" :
      "The SDK production build passed two-user session isolation checks with a simulated issuer.",
    simulated: zh ? "SDK 示例已通过模拟身份中心的浏览器登录测试。接入自己的中心后仍需验收。" :
      "The SDK example passed browser sign-in with a simulated issuer. Repeat the checks with your own issuer.",
    anonymous: zh ? "仅验证了匿名页面和受保护接口，登录流程尚未联测。" :
      "Only anonymous rendering and the protected endpoint were checked. Sign-in for this pair remains untested.",
    protocol: "",
  };
  return <>
    <p className="notice">{zh ? "验证记录" : "Test record"} · v{version} {zh ? "公开预览" : "public preview"} · {summary[pair.status]}</p>
    <details className="evidence">
      <summary>{zh ? "验证范围与源码" : "Test scope and source"} · {tested[pair.front]} + {tested[pair.back]}</summary>
      {pair.status === "lab" && <p>
        <DocLink href={url(lang, "start")}>{zh ? "双应用演示" : "Two-app demo"}</DocLink>
        {zh ? "使用浏览器核心和 Fetch 服务端核心，GitHub 登录由本地模拟。Playwright 覆盖弹窗、整页跳转、取消、草稿隔离和本站退出。" :
          " uses the browser and Fetch server cores with a local GitHub simulation. Playwright covered popup and redirect flows, cancellation, draft isolation and local sign-out."}
      </p>}
      {pair.status === "build" && <p>
        <a href={sdk + "/blob/v" + version + "/scripts/frameworks.mjs"}>frameworks.mjs</a> · <a href={sdk + "/blob/v" + version + "/scripts/ssr-fixture.mjs"}>ssr-fixture.mjs</a>
        {zh ? " 在临时 PostgreSQL 上核对两个用户的 /api/me 与 /auth/session，A 退出后 B 保持登录。" :
          " checked /api/me and /auth/session for two users with temporary PostgreSQL. B stayed signed in after A signed out. "}
        {pair.back === "next"
          ? (zh ? "Next.js 还检查了登录后的服务端 HTML 不包含另一用户的数据。" : "Next.js also checked signed-in SSR HTML for cross-user data leaks.")
          : (zh ? "Nuxt 检查匿名首屏和客户端水合，未验证登录后的服务端 HTML。" : "Nuxt checked anonymous HTML and hydration. Signed-in SSR HTML remains unverified.")}
      </p>}
      {pair.status === "simulated" && (python ? <p>
        <a href={tree + "/tests/interop"}>tests/interop</a>
        {zh ? " 用临时存储验证整页与弹窗登录、会话重放保护、退出、拒绝、取消和迟到回调。" :
          " used temporary storage to test redirect and popup sign-in, replay protection, logout, denial, cancellation and late callbacks."}
      </p> : <p>
        <a href={sdk + "/blob/v" + version + "/tests/ui.test.mjs"}>tests/ui.test.mjs</a>
        {zh ? " 验证弹窗登录、保留草稿、受保护接口、本站退出和待审核状态。" :
          " covered popup sign-in, draft preservation, protected API access, local sign-out and pending review."}
      </p>)}
      {(pair.status === "anonymous" || pair.status === "lab") && <p>
        {zh ? "本页默认示例在 Chrome 中渲染。未登录时 /auth/session 返回 200 anonymous 与 private, no-store，/api/me 返回 401。运行环境为 " :
          "Chrome rendered the default snippets. Signed out, /auth/session returned 200 anonymous with private, no-store and /api/me returned 401. Runtime was "}
        {python ? "Python 3.12.14" : tested.node}{zh ? "。" : "."}
      </p>}
      <p>{zh ? "已有用户表、增强准入和多副本部署需单独验证。" : "Test account mapping, enhanced admission and replica deployments separately."}</p>
      <p><a href={tree + "/examples/" + example}>examples/{example}</a>
        {python && <> · <a href={tree + "/examples/fastapi"}>examples/fastapi</a></>}
        {pair.status !== "build" && !python && <> · <a href={sdk + "/blob/v" + version + "/packages/server/examples/" + pair.back + ".mjs"}>packages/server/examples/{pair.back}.mjs</a></>}
      </p>
    </details>
  </>;
}

function Steps({ pair, lang, filters, change }: {
  pair: Pair; lang: Lang; filters: Filters; change: (patch: Partial<Filters>) => void;
}) {
  const zh = lang === "zh";
  const python = pair.back === "fastapi";
  const enhanced = !python && filters.access === "enhanced";
  const fullstack = pair.back === "next" || pair.back === "nuxt";
  const sources = { release: "GitHub Release", npm: zh ? "npm 精确版本" : "npm exact version", local: zh ? "本地 tgz" : "Local tgz" };
  const { release: version } = useVersion();
  const embedded = contracts[version].embedded && filters.mode === "embedded";
  const [name, code] = frontend(pair.front, lang, pair.back, version, filters.mode);
  return <>
    <section className="guide-step">
    <h2 id="install" className="step" data-step="01">{zh ? "安装依赖" : "Install packages"}</h2>
    <p className="wide">{python ? (zh ? "使用 Node.js 24+ 和 Python 3.11+ 虚拟环境，分别安装前后端依赖。" : "Use Node.js 24+ and a Python 3.11+ virtual environment.") :
      (zh ? "使用 Node.js 24 或更高版本，在现有项目中安装依赖。" : "Use Node.js 24 or later in your existing project.")}</p>
    <Code lang={lang} title={"JavaScript · " + (filters.packages === "npm" ? "npm" : sources[filters.packages])} mobileTitle={python ? "Node.js 24+ · Python 3.11+" : "Node.js 24+"}>{install(pair, filters.packages, enhanced, version)}</Code>
    {python && <Code lang={lang} title="Python · PyPI">{pythonInstall(version)}</Code>}
    </section>
    <section className="guide-step">
    <h2 id="configure" className="step" data-step="02">{zh ? "配置应用" : "Configure the app"}</h2>
    <p>{zh ? "在" : "In "}
      <DocLink href={url(lang, "manage") + "#register-app"}>{zh ? "管理端" : "administration"}</DocLink>
      {zh ? "登记 openid 和 profile，回调填写 " : " register openid and profile. Set the callback to "}
      <code>https://blog.example.com/auth/callback</code>{zh ? "。把示例替换为真实配置，仅在后端注入。" : ". Replace the examples on the server only."}</p>
    <p>{zh ? "确认 Blog 的环境和回调一致，再交付客户端凭据、绑定访问策略并检查接入。新应用默认关闭，检查通过后再启用。" :
      "Match the Blog environment and callback. Deliver the credentials, bind an access policy and run the setup checks before enabling the app. New apps start disabled."}{" "}
      <DocLink href={url(lang, "manage") + "#check-setup"}>{zh ? "逐项检查接入" : "Review the setup checklist"}</DocLink></p>
    {contracts[version].embedded && <div className="options">
      <label><input type="checkbox" checked={embedded} onChange={e => change({ mode: e.target.checked ? "embedded" : "" })}/>
        {zh ? "同页登录" : "Embedded sign-in"}</label>
      <DocLink href={url(lang, "identity") + "?version=" + version + "#availability"}>{zh ? "检查登录框域名与网站来源" : "Check the frame and parent origins"}</DocLink>
    </div>}
    {embedded && <p>{embeddedRequirement[lang]} {zh ? "将 Blog 的网站来源登记为" : "Register the Blog parent origin as"} <code>https://blog.example.com</code>{zh ? "。登录框使用另一个 HTTPS 主机。" : ". Serve the frame from a separate HTTPS host."}</p>}
    <div className="config">
      <div id="environment"><Code lang={lang} compact title={zh ? "服务端环境变量" : "Server environment"}>{`SEER_ISSUER=https://id.example.com/api/auth
SEER_CLIENT_ID=REPLACE_WITH_CLIENT_ID
SEER_CLIENT_SECRET=REPLACE_WITH_SECRET
SEER_APP_URL=https://blog.example.com${embedded ? "\nSEER_FRAME_ORIGIN=https://login.example.com" : ""}
${python ? "SEER_SQLITE_PATH=/var/lib/example/sessions.sqlite" : "NODE_ENV=production\nDATABASE_URL=REPLACE_WITH_SITE_POSTGRES_URL"}${python && filters.identity ? "\nSITE_DB_PATH=/var/lib/example/site.sqlite" : ""}${enhanced ? `
SEER_SERVICE_ORIGIN=https://access.id.example.com
SEER_SERVICE_KEY=REPLACE_WITH_SERVICE_KEY
SEER_CERT_FILE=/run/secrets/client.crt
SEER_KEY_FILE=/run/secrets/client.key
SEER_CA_FILE=/run/secrets/service.ca` : ""}`}</Code></div>
      <div className="callout warn"><Asset name="warning"/>{zh ? "密钥仅保存在服务端。" : "Keep secrets on the server."}</div>
      <div className="mobile-reading"><a href="#environment">{zh ? "查看服务端环境变量" : "View server variables"}<Asset name="right"/></a><ThemeToggle lang={lang} text/></div>
    </div>
    </section>
    <section className="guide-step">
    <h2 id="server" className="step" data-step="03">{zh ? "启动服务端" : "Start the backend"}</h2>
    {python ? <p>{zh ? "为 SQLite 预先创建私有可写目录。Python 示例不包含增强准入，Uvicorn 只应信任已知代理。" : "Create a private writable directory for SQLite. This example omits enhanced admission. Only trust known proxies in Uvicorn."}</p> :
      <p>{zh ? "先按" : "Follow "}<DocLink href={url(lang, "sdk") + (zh ? "#持久存储" : "#durable-storage")}>{zh ? "持久存储初始化" : "store setup"}</DocLink>{zh ? "执行 store.setup()。先挂载认证路由，再注册全局表单中间件。" : " to run store.setup(). Mount auth before global form parsers."}</p>}
    {filters.identity && <p>{zh ? "本例假设业务库里有 site_identity(issuer, subject, active) 绑定表，前两列组成唯一键。按已有表结构调整查询，事先用可信流程绑定测试用户。" : "This example assumes a site_identity(issuer, subject, active) table in your app database, uniquely keyed by the first two columns. Adapt the query and link a test account through a trusted process first."}</p>}
    {backend(pair.back, enhanced, Boolean(filters.identity)).map(([title, source]) => <Code key={title} title={title} lang={lang}>{source}</Code>)}
    {filters.identity && <p>{zh ? "上线前按 issuer 与 subject 的组合关联本地记录。未绑定时拒绝。使用 " : "Link local records by issuer and subject and deny unmapped users. Use "}
      <code>{python ? "create_auth(authorize=...)" : "authorize"}</code>
      {zh ? " 限制访问，业务查询再按本地用户过滤。参见" : " and scope business queries by local user. See "}
      <DocLink href={url(lang, "sdk")}>{zh ? "账号关联" : "identity mapping"}</DocLink>{zh ? '。' : '.'}</p>}
    {enhanced && <p>{zh ? "示例使用服务器端的增强准入包。将私有入口、服务密钥及三个 PEM 文件路径注入示例指定的环境变量，确保服务身份已登记。模拟撤权与网络失败，确认两者都阻止访问。参见" : "Inject the service origin, key and the three PEM file paths through the indicated server variables. Register this service identity first. Test denial on revocation and network failure. See "}
      <DocLink href={url(lang, "reference")}>{zh ? "增强准入" : "enhanced admission"}</DocLink>{zh ? '。' : '.'}</p>}

    {!fullstack && <Code lang={lang} title="Shell">{python ? "python -m uvicorn app:app --host 127.0.0.1 --port 4100 --no-access-log" : "node server.mjs"}</Code>}
    {fullstack && <p>{zh ? "沿用项目的开发或生产启动命令。在 Node 服务器上运行，确保框架收到正确的对外 HTTPS 源。不能使用纯静态导出承载认证路由。" : "Use your app's normal scripts on a Node server. Ensure the framework sees the public HTTPS origin. Auth routes require a runtime server."}</p>}
    </section>
    <section className="guide-step">
    <h2 id="button" className="step" data-step="04">{zh ? "添加登录按钮" : "Add the sign-in button"}</h2>
    {pair.front === "browser" && <p>{zh ? "在页面放置 " : "Add "}<code>{'<div id="sign-in"></div>'}</code>{zh ? "，通过打包工具加载模块。页面卸载时调用 cleanup()。" : " before loading the bundled module. Call cleanup() on unmount."}</p>}
    {pair.back === "next" && <p>{zh ? "本例使用 App Router。保留根布局 app/layout.jsx 或 app/layout.tsx，登录组件运行在客户端。" : "This example uses App Router. Keep your root app/layout.jsx or app/layout.tsx. The sign-in control is a Client Component."}</p>}
    {pair.front === "vue" && pair.back !== "nuxt" && <p>
      {zh ? "在 Vue 入口文件挂载应用前，先" : "Before mounting the Vue app, "}
      <DocLink href={url(lang, "components") + "#register"}>{zh ? "注册 SeerAuth 插件" : "register the SeerAuth plugin"}</DocLink>
      {zh ? "，再在文章页使用下面的组件。" : ", then render this component on the article page."}
    </p>}
    {pair.back === "nuxt" && <p>{zh ? "如果项目有 app/app.vue，在它的模板中加入 " : "If your project has app/app.vue, include "}<code>{"<NuxtPage />"}</code>{zh ? "，让路由页面能够渲染。" : " in its template so the route can render."}</p>}
    <Code lang={lang} title={name}>{code}</Code>
    </section>
    <section className="guide-step">
    <h2 id="verify" className="step" data-step="05">{zh ? "验证登录" : "Verify sign-in"}</h2>
    <p>{zh ? "在 /articles 渲染组件。前后端分开运行时，按下方说明配置同源代理。登录后，确认 /auth/session 的 status 为 authenticated，再访问 /api/me。退出后，/api/me 应返回 401，/auth/session 应返回 200，status 为 anonymous。" :
      "Render the component on /articles. For split deployments, set up the same-origin proxy below. Sign in, check that /auth/session reports authenticated, then visit /api/me. After sign-out, /api/me should return 401 and /auth/session should return 200 with status anonymous."}</p>
    <p>{zh ? "启用应用后，用有权访问的测试账户完整登录一次。先确认 Blog 后端的 /api/me 返回当前用户，再恢复草稿。取消或被拒时保留输入，换账号后隔离草稿。" :
      "After enabling Blog, sign in with an allowed test account. Confirm that Blog’s /api/me returns that user before restoring the draft. Keep input on cancel or denial and isolate drafts across accounts."}</p>
    <DocLink href={url(lang, "troubleshooting") + "#session-check"}>{zh ? "登录后仍是访客" : "Still signed out?"}</DocLink>{" · "}
    <DocLink href={url(lang, "reference") + "#response"}>{zh ? "查看会话响应" : "See the session response"} <Asset name="right"/></DocLink>
    <Evidence pair={pair} lang={lang}/>
    </section>
    <div className="guide-options">
      <h2 id="options">{zh ? "安装来源与接入选项" : "Package sources and integration options"}</h2>
      <div className="options sources" role="radiogroup" aria-label={zh ? "JavaScript 安装来源" : "JavaScript source"}>
        {packageSources.map((source) => <label key={source}>
          <input type="radio" name="source" value={source} checked={filters.packages === source} onChange={() => change({ packages: source })}/>
          {sources[source]}{source === defaultPackageSource && <small aria-hidden="true">{zh ? "默认" : "Default"}</small>}
        </label>)}
      </div>
      {filters.packages === "release" && <p>
        <a href={sdk + "/releases/tag/v" + version}>SDK v{version}</a>
        {zh ? " 的归档需一起安装。使用本地文件前先" : " · Install all required archives together. For local copies, first "}
        <DocLink href={url(lang, "releases")}>{zh ? "核对 SHA256SUMS" : "verify SHA256SUMS"}</DocLink>{zh ? "。" : "."}
      </p>}
      {filters.packages === "npm" && <p>
        {zh ? `第 1 步的 npm 命令将所选 SDK 包固定到 ${version}，只安装当前组合需要的依赖。` :
          `The npm command pins the SDK packages for your stack to ${version}.`}
      </p>}
      {filters.packages === "local" && <p>{zh ? "按" : "Follow the "}<DocLink href={url(lang, "releases") + "?version=" + version + "#selected-release"}>{zh ? "归档准备步骤" : "archive instructions"}</DocLink>{zh ? "将归档放到相邻的 ../seer-sdk/dist。在应用根目录执行第 1 步。" : " to populate the adjacent ../seer-sdk/dist. Run this command from the app root."}</p>}
      <div className="options">
        <label><input type="checkbox" checked={filters.identity === "existing"} onChange={(e) => change({ identity: e.target.checked ? "existing" : "" })}/>
          {zh ? "使用已有用户表" : "Use an existing user table"}</label>
        {!python && <label><input type="checkbox" checked={filters.access === "enhanced"} onChange={(e) => change({ access: e.target.checked ? "enhanced" : "" })}/>
          {zh ? "增强准入" : "Enhanced admission"}</label>}
      </div>
      <a href="#install">{zh ? "返回安装命令" : "Back to install command"} <Asset name="right"/></a>
    </div>
  </>;
}
