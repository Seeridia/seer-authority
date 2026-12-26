"use client";

import { useEffect, useState } from "react";
import { ArrowRight, RotateCcw } from "lucide-react";
import { sdk, url, type Lang } from "@/lib/navigation";
import { backend, backends, frontend, frontends, install, matrix, tested, type Pair } from "@/lib/examples";
import { CopyButton } from "./controls";
import { Code } from "./code";

const initial = { frontend: "", backend: "", status: "", pair: "", identity: "", access: "", packages: "" };
type Filters = typeof initial;
const key = (p: Pair) => p.front + "-" + p.back;
const matches = (s: Filters) => matrix.filter((p) => (!s.frontend || p.front === s.frontend)
  && (!s.backend || p.back === s.backend) && (!s.status || p.status === s.status));

function parseFilters() {
  const params = new URLSearchParams(location.search);
  const allowed: Record<keyof Filters, string[]> = {
    frontend: Object.keys(frontends), backend: Object.keys(backends), status: [...new Set(matrix.map((p) => p.status))],
    pair: matrix.map(key), identity: ["existing"], access: ["enhanced"], packages: ["release"],
  };
  const state = { ...initial };
  for (const name of Object.keys(allowed) as (keyof Filters)[]) {
    const value = params.get(name);
    if (value && allowed[name].includes(value)) state[name] = value;
  }
  return state;
}

function encode(state: Filters) {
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
  const rows = matches(filters);
  const pair = rows.find((p) => key(p) === filters.pair) ?? rows[0];
  const statuses = {
    anonymous: zh ? "已测匿名访问" : "Anonymous tested",
    simulated: zh ? "已测模拟登录" : "Test issuer login",
    protocol: zh ? "仅协议参考" : "Protocol only",
  };
  const share = { ...filters, pair: pair ? key(pair) : "" };
  if (!pair || pair.status === "protocol" || pair.back === "fastapi") share.access = "";
  if (!pair || pair.status === "protocol") share.identity = share.packages = "";
  const labels = [
    ["frontend", zh ? "前端" : "Frontend", frontends],
    ["backend", zh ? "后端" : "Backend", backends],
    ["status", zh ? "状态" : "Status", statuses],
  ] as const;
  return <>
    <div className="picker">
      <div className="picker-head">
        <strong>{zh ? "互操作矩阵" : "Interoperability"}</strong>
        <button type="button" onClick={() => change(initial)}><RotateCcw size={14}/>{zh ? "重置" : "Reset"}</button>
      </div>
      <div className="fields">
        {labels.map(([name, label, options]) => <label key={name}>{label}
          <select value={filters[name]} onChange={(e) => change({ [name]: e.target.value })}>
            <option value="">{zh ? "全部" : "All"}</option>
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

function Steps({ pair, lang, filters, change }: {
  pair: Pair; lang: Lang; filters: Filters; change: (patch: Partial<Filters>) => void;
}) {
  const zh = lang === "zh";
  const python = pair.back === "fastapi";
  const enhanced = !python && filters.access === "enhanced";
  const fullstack = pair.back === "next" || pair.back === "nuxt";
  const release = filters.packages === "release";
  const [name, code] = frontend(pair.front, lang, pair.back);
  const example = fullstack ? pair.back : pair.front === "browser" ? "html" : pair.front;
  return <>
    <p className="notice">{zh ? "0.1.0 预览教程，尚未核实此组合与真实中心的端到端登录。npm 发布待完成。" : "Preview 0.1.0. Login against a real issuer is unverified. npm publication is pending."}</p>
    <details className="evidence">
      <summary>{zh ? "验证范围与源码" : "Test scope and source"} · {tested[pair.front]} + {tested[pair.back]}</summary>
      <p>{zh ? "Chrome 已渲染默认示例。未登录时 /auth/session 返回 200 anonymous 且禁止缓存，/api/me 返回 401。运行环境为 " : "Chrome rendered the default snippets. When signed out, /auth/session returned 200 anonymous with no-store and /api/me returned 401. Runtime was "}
        {python ? "Python 3.12.14" : tested.node}{zh ? "。" : "."}</p>
      {pair.status === "simulated" && <p>{zh ? "另在 SDK 的 tests/interop 中使用模拟身份中心验证了整页和弹窗登录、退出、拒绝、取消和迟到回调。该测试使用临时存储。" : "The separate SDK tests/interop suite used a synthetic issuer and temporary storage to verify redirects, popup sign-in, logout, denial, cancellation and a late callback."}</p>}
      <p>{zh ? "尚未核验此教程的持久化登录、已有用户表、增强准入、多副本或服务端登录态渲染。" : "Persistent login, identity mapping, enhanced admission, replicas and signed-in SSR remain unverified for these snippets."}</p>
      <p><a href={sdk}>{zh ? "SDK 预览源码" : "SDK preview source"}</a> · <code>examples/{example}</code>
        {python && <> · <code>examples/fastapi</code></>}
        {!fullstack && !python && <> · <code>packages/server/examples/{pair.back}.mjs</code></>}
      </p>
    </details>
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
    <div className="options">
      <label><input type="radio" name="source" checked={!release} onChange={() => change({ packages: "" })}/>{zh ? "本地打包" : "Local archives"}</label>
      <label><input type="radio" name="source" checked={release} onChange={() => change({ packages: "release" })}/>{zh ? "Release 候选地址" : "Candidate Release URLs"}</label>
    </div>
    {release ? <p>{zh ? "先核对 " : "Check the "}<a href={sdk + "/releases"}>GitHub Releases</a>{zh ? " 中是否有以下附件。地址是发布目标，缺少附件请切换到本地打包。" : " assets before use. These are target URLs. Use local archives if missing."}</p> :
      <p>{zh ? "先按" : "First follow "}<a href={url(lang, "releases")}>{zh ? "源码打包步骤" : "source packaging"}</a>{zh ? "生成相邻目录 ../seer-sdk/dist 的 tgz。下列命令在应用根目录执行。" : " to populate ../seer-sdk/dist next to the application. Run the command from the app root."}</p>}
    <Code lang={lang} title="Shell">{install(pair, release, enhanced)}</Code>
    {python ? <>
      <p>{zh ? "后端使用 Python 3.11+ 和相邻的 SDK 源码。在隔离环境中安装。为 SQLite 预先创建私有可写目录。" : "Use Python 3.11+ and the adjacent SDK checkout in an isolated environment. Create a private writable directory for SQLite."}</p>
      <Code lang={lang} title="Shell">{"python -m pip install '../seer-sdk/python[fastapi]' uvicorn"}</Code>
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
