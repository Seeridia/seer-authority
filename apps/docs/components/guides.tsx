"use client";

import { useEffect, useState } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { sdk, url, version, type Lang } from "@/lib/navigation";
import {
  backend, backends, defaultPackageSource, frontend, frontends, install,
  matrix, packageSources, pythonInstall, tested, type PackageSource, type Pair,
} from "@/lib/examples";
import { CopyButton } from "./controls";
import { Code } from "./code";

const options = { frontend: "", backend: "", status: "", pair: "", identity: "", access: "" };
type Filters = typeof options & { packages: PackageSource };
const initial: Filters = { ...options, packages: defaultPackageSource };
const key = (p: Pair) => p.front + "-" + p.back;
const matches = (s: Filters) => matrix.filter((p) => (!s.frontend || p.front === s.frontend)
  && (!s.backend || p.back === s.backend)
  && (s.status === "preview" ? p.status !== "protocol" : !s.status || p.status === s.status));

function parseFilters() {
  const params = new URLSearchParams(location.search);
  const allowed: Record<keyof typeof options, string[]> = {
    frontend: Object.keys(frontends), backend: Object.keys(backends), status: ["preview", ...matrix.map((p) => p.status)],
    pair: matrix.map(key), identity: ["existing"], access: ["enhanced"],
  };
  const state = { ...initial, packages: packageSources.find((s) => s === params.get("packages")) ?? defaultPackageSource };
  for (const name of Object.keys(allowed) as (keyof typeof options)[]) {
    const value = params.get(name);
    if (value && allowed[name].includes(value)) state[name] = value;
  }
  return state;
}

function encode(state: Partial<Filters>) {
  const params = new URLSearchParams();
  for (const [field, value] of Object.entries(state)) if (value) params.set(field, value);
  return params.size ? "?" + params : "";
}

export function Quickstart({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const [filters, setFilters] = useState(initial);
  useEffect(() => {
    const read = () => setFilters(parseFilters());
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  // The exported page initially has every pair. Re-align the fragment after
  // hydration changes the height of the matrix and replaces the chosen guide.
  useEffect(() => {
    if (filters === initial || !location.hash) return;
    const target = location.hash === "#selected-guide"
      ? document.getElementById("selected-guide")
      : document.querySelector(":target");
    target?.scrollIntoView({ block: "start" });
  }, [filters]);
  function change(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    if (!matches(next).some((p) => key(p) === next.pair)) next.pair = "";
    history.replaceState(history.state, "", location.pathname + encode(next));
    setFilters(next);
  }
  function reset() {
    history.replaceState(history.state, "", location.pathname);
    setFilters(initial);
  }
  const rows = matches(filters);
  const pair = rows.find((p) => key(p) === filters.pair) ?? rows[0];
  const statuses = {
    preview: zh ? "有预览教程" : "Preview guides",
    lab: zh ? "真实中心示例" : "Local issuer demo",
    build: zh ? "双用户生产构建" : "Two-user build",
    simulated: zh ? "模拟登录" : "Simulated login",
    anonymous: zh ? "仅匿名访问" : "Anonymous only",
    protocol: zh ? "仅协议参考" : "Protocol only",
  };
  const share: Partial<Filters> = { ...filters, pair: pair ? key(pair) : "" };
  if (!pair || pair.status === "protocol" || pair.back === "fastapi") share.access = "";
  if (!pair || pair.status === "protocol") {
    share.identity = "";
    delete share.packages;
  }
  const labels = [
    ["frontend", zh ? "前端" : "Frontend", frontends],
    ["backend", zh ? "后端" : "Backend", backends],
    ["status", zh ? "状态" : "Status", statuses],
  ] as const;
  return <>
    <div className="picker">
      <div className="picker-head">
        <strong>{zh ? "互操作矩阵" : "Interoperability"}</strong>
        <button type="button" onClick={reset}><RotateCcw size={14}/>{zh ? "重置" : "Reset"}</button>
      </div>
      <div className="fields">
        {labels.map(([name, label, options]) => <label key={name}>{label}
          <select value={filters[name]} onChange={(e) => change({ [name]: e.target.value })}>
            <option value="">{name === "status" ? (zh ? "全部收录组合" : "All listed pairs") : (zh ? "全部" : "All")}</option>
            {Object.entries(options).map(([value, name]) => <option key={value} value={value}>{name}</option>)}
          </select>
        </label>)}
      </div>
      <div className="pairs" role="group" aria-label={zh ? "选择组合" : "Select a pair"}>
        {rows.map((p) => <button type="button" key={key(p)} aria-pressed={p === pair}
          onClick={() => change({ pair: key(p) })}>
          <span>{frontends[p.front]} <ArrowRight size={13}/> {backends[p.back]}</span>
          <small>{statuses[p.status]}</small>
        </button>)}
      </div>
      <div className="picker-bottom">
        <span role="status">{zh ? `匹配 ${rows.length} 个组合` : `${rows.length} matching pairs`}</span>
        <CopyButton lang={lang} query={encode(share)}/>
      </div>
    </div>
    {!pair ? <p className="notice">{zh ? "此筛选没有已收录组合。重置筛选，或使用" : "No listed combinations match. Reset filters or use "}<a href={url(lang, "oidc")}>{zh ? "标准 OIDC" : "standard OIDC"}</a>{zh ? '。' : '.'}</p> :
      <section key={key(pair)} id="selected-guide">
        <h3>{frontends[pair.front]} + {backends[pair.back]}</h3>
        {pair.status !== "protocol" ? <Steps pair={pair} lang={lang} filters={filters} change={change}/> :
          <p>{zh ? "这两个适配器共享 HTTP v1，尚无联合验证，不生成安装教程。可参考" : "These adapters target HTTP v1. This pair has no verified guide. Review the "}
            <a href={url(lang, "reference")}>{zh ? "站内协议" : "site protocol"}</a>{zh ? "，或切换到有教程的组合。" : " or switch to a pair with a guide."}</p>}
      </section>}
  </>;
}

function Evidence({ pair, lang }: { pair: Pair; lang: Lang }) {
  const zh = lang === "zh";
  const python = pair.back === "fastapi";
  const example = pair.status === "build" ? pair.back : pair.front === "browser" ? "html" : pair.front;
  const tree = sdk + "/tree/v" + version;
  const summary = {
    lab: zh ? "Blog 和 Notes 已在本机通过真实中心联调。下方 Node.js 示例另用通用适配器，仅测了匿名访问。" :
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
    <p className="notice">v{version} {zh ? "公开预览" : "public preview"} · {summary[pair.status]}</p>
    <details className="evidence">
      <summary>{zh ? "验证范围与源码" : "Test scope and source"} · {tested[pair.front]} + {tested[pair.back]}</summary>
      {pair.status === "lab" && <p>
        <a href={url(lang, "start")}>{zh ? "双应用演示" : "Two-app demo"}</a>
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
  const [name, code] = frontend(pair.front, lang, pair.back);
  return <>
    <Evidence pair={pair} lang={lang}/>
    <div className="options">
      <label><input type="checkbox" checked={filters.identity === "existing"} onChange={(e) => change({ identity: e.target.checked ? "existing" : "" })}/>
        {zh ? "已有用户表" : "Existing users"}</label>
      {!python && <label><input type="checkbox" checked={filters.access === "enhanced"} onChange={(e) => change({ access: e.target.checked ? "enhanced" : "" })}/>
        {zh ? "增强准入" : "Enhanced admission"}</label>}
    </div>
    {python && <p>{zh ? "Python 示例仅提供标准登录。反向代理必须保留公开 Host 和 HTTPS 协议，Uvicorn 只应信任已知代理。" : "The Python example uses standard login only. Preserve the public Host and HTTPS scheme, and trust forwarded headers only from your proxy in Uvicorn."}</p>}
    <h4>{zh ? "1. 登记应用，配置服务器" : "1. Register the app and set server variables"}</h4>
    <p>{zh ? "使用 Node.js 24+ 和已有的前端项目。在" : "Use Node.js 24+ and an existing frontend. In "}
      <a href={url(lang, "manage")}>{zh ? "管理端" : "administration"}</a>
      {zh ? "登记 openid 和 profile，回调填写 " : " register openid and profile. Set the callback to "}
      <code>https://blog.example.com/auth/callback</code>{zh ? "。把示例替换为真实配置，仅在后端注入。" : ". Replace the examples on the server only."}</p>
    <Code lang={lang} title={zh ? "服务端环境变量" : "Server environment"}>{`SEER_ISSUER=https://id.example.com/api/auth
SEER_CLIENT_ID=REPLACE_WITH_CLIENT_ID
SEER_CLIENT_SECRET=REPLACE_WITH_SECRET
SEER_APP_URL=https://blog.example.com
${python ? "SEER_SQLITE_PATH=/var/lib/example/sessions.sqlite" : "NODE_ENV=production\nDATABASE_URL=REPLACE_WITH_SITE_POSTGRES_URL"}${python && filters.identity ? "\nSITE_DB_PATH=/var/lib/example/site.sqlite" : ""}${enhanced ? `
SEER_SERVICE_ORIGIN=https://access.id.example.com
SEER_SERVICE_KEY=REPLACE_WITH_SERVICE_KEY
SEER_CERT_FILE=/run/secrets/client.crt
SEER_KEY_FILE=/run/secrets/client.key
SEER_CA_FILE=/run/secrets/service.ca` : ""}`}</Code>
    <h4>{zh ? "2. 安装同版依赖" : "2. Install matching dependencies"}</h4>
    <div className="options sources" role="radiogroup" aria-label={zh ? "JavaScript 安装来源" : "JavaScript source"}>
      {packageSources.map((source) => <label key={source}>
        <input type="radio" name="source" value={source} checked={filters.packages === source} onChange={() => change({ packages: source })}/>
        {sources[source]}{source === defaultPackageSource && <small aria-hidden="true">{zh ? "首选" : "Preferred"}</small>}
      </label>)}
    </div>
    {filters.packages === "release" && <p>
      <a href={sdk + "/releases/tag/v" + version}>SDK v{version}</a>
      {zh ? " 已发布。用同一条命令安装所需归档。使用本地文件前可先" : " is published. Install all required archives together. For local copies, first "}
      <a href={url(lang, "releases")}>{zh ? "核对 SHA256SUMS" : "verify SHA256SUMS"}</a>{zh ? "。" : "."}
    </p>}
    {filters.packages === "npm" && <p>
      {zh ? `9 个 JS 包均已在 npm 发布。下方命令将所选 SDK 包固定到 ${version}，只安装当前组合需要的依赖。` :
        `All nine JS packages are published on npm at ${version}. This command pins only the packages needed for your stack.`}
    </p>}
    {filters.packages === "local" && <p>{zh ? "按" : "Follow the "}<a href={url(lang, "releases")}>{zh ? "下载或打包步骤" : "download or pack steps"}</a>{zh ? "将归档放到相邻的 ../seer-sdk/dist。下列命令在应用根目录执行。" : " to populate the adjacent ../seer-sdk/dist. Run this command from the app root."}</p>}
    <Code lang={lang} title="JavaScript · npm" wrap>{install(pair, filters.packages, enhanced)}</Code>
    {python ? <>
      <p>{zh ? "在 Python 3.11+ 虚拟环境中从 " : "In a Python 3.11+ virtual environment, install the backend from "}
        <a href={"https://pypi.org/project/seer-authority/" + version + "/"}>PyPI</a>
        {zh ? " 安装后端。为 SQLite 预先创建私有可写目录。" : ". Create a private writable directory for SQLite."}</p>
      <Code lang={lang} title="Python · PyPI" wrap>{pythonInstall}</Code>
    </> : <p>{zh ? "新数据库先执行" : "Run the "}<a href={url(lang, "sdk")}>{zh ? "持久存储初始化" : "store setup"}</a>{zh ? "中的 store.setup()。先挂载认证路由，再注册解析表单的全局中间件。" : " with store.setup() before starting. Mount auth before global form parsers."}</p>}
    <h4>{zh ? "3. 挂载后端和受保护接口" : "3. Mount the backend and protected API"}</h4>
    {filters.identity && <p>{zh ? "本例假设业务库里有 site_identity(issuer, subject, active) 绑定表，前两列组成唯一键。按已有表结构调整查询，事先用可信流程绑定测试用户。" : "This example assumes a site_identity(issuer, subject, active) table in your app database, uniquely keyed by the first two columns. Adapt the query and link a test account through a trusted process first."}</p>}
    {backend(pair.back, enhanced, Boolean(filters.identity)).map(([title, source]) => <Code key={title} title={title} lang={lang}>{source}</Code>)}
    {filters.identity && <p>{zh ? "上线前按 issuer 与 subject 的组合关联本地记录。未绑定时拒绝。使用 " : "Link local records by issuer and subject and deny unmapped users. Use "}
      <code>{python ? "create_auth(authorize=...)" : "authorize"}</code>
      {zh ? " 限制访问，业务查询再按本地用户过滤。参见" : " and scope business queries by local user. See "}
      <a href={url(lang, "sdk")}>{zh ? "账号关联" : "identity mapping"}</a>{zh ? '。' : '.'}</p>}
    {enhanced && <p>{zh ? "示例使用服务器端的增强准入包。将私有入口、服务密钥及三个 PEM 文件路径注入示例指定的环境变量，确保服务身份已登记。模拟撤权与网络失败，确认两者都阻止访问。参见" : "Inject the service origin, key and the three PEM file paths through the indicated server variables. Register this service identity first. Test denial on revocation and network failure. See "}
      <a href={url(lang, "reference")}>{zh ? "增强准入" : "enhanced admission"}</a>{zh ? '。' : '.'}</p>}
    <h4>{zh ? "4. 加入登录入口" : "4. Add the sign-in control"}</h4>
    {pair.front === "browser" && <p>{zh ? "在页面放置 " : "Add "}<code>{'<div id="sign-in"></div>'}</code>{zh ? "，通过打包工具加载模块。页面卸载时调用 cleanup()。" : " before loading the bundled module. Call cleanup() on unmount."}</p>}
    {pair.back === "next" && <p>{zh ? "本例使用 App Router。保留根布局 app/layout.jsx 或 app/layout.tsx，登录组件运行在客户端。" : "This example uses App Router. Keep your root app/layout.jsx or app/layout.tsx. The sign-in control is a Client Component."}</p>}
    {pair.back === "nuxt" && <p>{zh ? "如果项目有 app/app.vue，在它的模板中加入 " : "If your project has app/app.vue, include "}<code>{"<NuxtPage />"}</code>{zh ? "，让路由页面能够渲染。" : " in its template so the route can render."}</p>}
    <Code lang={lang} title={name}>{code}</Code>
    <p>{zh ? "将组件放在 /articles 页面。启动应用后，通过 HTTPS 站点测试登录并访问 /api/me。" : "Render this on /articles. Start the site, sign in over HTTPS and request /api/me."}</p>
    {!fullstack && <Code lang={lang} title="Shell">{python ? "python -m uvicorn app:app --host 127.0.0.1 --port 4100 --no-access-log" : "node server.mjs"}</Code>}
    {fullstack && <p>{zh ? "沿用项目的开发或生产启动命令。在 Node 服务器上运行，确保框架收到正确的对外 HTTPS 源。不能使用纯静态导出承载认证路由。" : "Use your app's normal scripts on a Node server. Ensure the framework sees the public HTTPS origin. Auth routes require a runtime server."}</p>}
  </>;
}

export function ComponentDemo({ lang }: { lang: Lang }) {
  const [front, setFront] = useState<Pair["front"]>("browser");
  const [phase, setPhase] = useState("idle");
  const [title, code] = frontend(front, lang);
  const zh = lang === "zh";
  const states = {
    idle: zh ? "登录" : "Sign in",
    waiting: zh ? "正在等待，可取消" : "Waiting, cancel available",
    blocked: zh ? "弹窗被阻止，改用整页登录" : "Popup blocked. Try redirect",
    review: zh ? "等待审核 · DEMO-01" : "Pending review · DEMO-01",
    authenticated: zh ? "River · 退出此应用" : "River · Sign out",
  };
  return <>
    <div className="options">
      {Object.entries(frontends).map(([value, label]) => <button type="button" key={value}
        aria-pressed={front === value} onClick={() => setFront(value as Pair["front"])}>{label}</button>)}
    </div>
    <div className="preview">
      <label>{zh ? "状态示意 · 不发起登录" : "Preview only · no login"}
        <select value={phase} onChange={(e) => setPhase(e.target.value)}>
          {Object.keys(states).map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
      <span role="status">{states[phase as keyof typeof states]}</span>
    </div>
    <Code lang={lang} title={title}>{code}</Code>
  </>;
}
