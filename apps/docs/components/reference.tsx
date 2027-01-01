"use client";

import { useMemo, useEffect, useState, type ReactNode } from "react";
import { embeddedRequirement, frontend, frontends, previewInstall, previewNotice, previewPackages, pythonInstall, type Pair } from "@/lib/examples";
import { authority, authorityVersion, isPreviewVersion, prefix, sdk, sdkReleases, url, type Lang, type PreviewVersion, type SdkVersion } from "@/lib/navigation";
import { DocLink, useVersion, readPreference, savePreference } from "./preferences";
import contracts from "@/lib/sdk-contract.json";
import { Asset } from "./asset";
import { Playground } from "./embedded-guide";
import { Code } from "./code";
import { CopyButton } from "./controls";
import { selectedPair, pairForFront, pairId } from "@/lib/reading";
import { keepPosition } from "./position";
import { EmbeddedNotice } from "./stack-tabs";

export function Embedded({ lang, children, fallback }: { lang: Lang; children: ReactNode; fallback?: string }) {
  const { release } = useVersion();
  if (contracts[release].embedded) return children;
  return fallback ? <p>SDK {release} · {fallback}</p> :
    <div id="embedded-required" data-replaces="frame-handoff"><EmbeddedNotice lang={lang}/></div>;
}

export function ComponentDemo({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release, filters, change } = useVersion();
  const pair = selectedPair(filters);
  const [preferred, setPreferred] = useState<Pair["front"]>("react");
  const front = filters.pair && pair ? pair.front : preferred;
  const [phase, setPhase] = useState("idle");
  const states = {
    idle: zh ? "使用 SEER 登录" : "Sign in with SEER",
    waiting: zh ? "等待确认 · 点击取消" : "Waiting · Cancel",
    blocked: zh ? "弹窗被阻止 · 改在当前窗口登录" : "Popup blocked · Continue in this window",
    review: zh ? "等待审核 · DEMO-01" : "Pending review · DEMO-01",
    authenticated: zh ? "River · 退出此应用" : "River · Sign out of this app",
  };
  useEffect(() => {
    const requested = new URLSearchParams(location.search).get("frontend") ?? readPreference("seer-docs-component");
    if (requested && Object.hasOwn(frontends, requested)) {
      savePreference("seer-docs-component", requested);
      setPreferred(requested as Pair["front"]);
    }
  }, []);
  const contract = contracts[release];
  const [title, snippet] = frontend(front, lang, undefined, release, "embedded");
  const vue = front === "vue";

  const buttonPreview = <div className="preview" id={contract.embedded?"button-preview":"preview"} data-replaces={contract.embedded ? undefined : "button-preview"} data-section={zh ? "按钮状态" : "Button states"}>
    <button type="button" className="sign" onClick={() => setPhase(phase === "idle" ? "waiting" : "idle")}>
      <Asset name="flower-button"/><span role="status">{states[phase as keyof typeof states]}</span>
    </button>
    <label>{frontends[front]}　/　{zh ? "简体中文" : "English"}
      <select aria-label={zh ? "状态示意，不发起登录" : "Preview only, no sign-in"} value={phase} onChange={e => setPhase(e.target.value)}>
        {Object.keys(states).map(name => <option key={name} value={name}>{name === "idle" ? (zh ? "仅预览，不登录" : "Preview only") : states[name as keyof typeof states]}</option>)}
      </select>
    </label>
    {phase !== "idle" && <small>{zh ? "仅预览按钮状态，不会登录或读取账户。" : "This preview won’t sign you in or read your account."}</small>}
  </div>;
  const preview = <>{contract.embedded && <Playground lang={lang}/>}{buttonPreview}</>;
  return <div data-front={front}>
    <h1>{vue ? (zh ? "在 Vue 中使用登录按钮" : "Sign-in button for Vue") : front === "browser" ? "mountSignIn" : "SignInButton"}</h1>

    <div id="example" className="tabs" data-replaces="install register render" data-section={zh ? "示例" : "Example"}>
      {(["react", "vue", "svelte", "browser"] as const).map(id => <button type="button" key={id} aria-pressed={front === id}
        onClick={() => {
          if (!pair) return;
          change({ pair: pairId(pairForFront(id, pair)), frontend: "", backend: "", status: "" });
          savePreference("seer-docs-component", id);
          setPreferred(id); setPhase("idle");
        }}>{frontends[id]}</button>)}
    </div>
    {vue && <>
      <Code lang={lang} id="install" section={zh ? "安装" : "Install"} compact title={zh ? "终端" : "Terminal"}>{`npm install --save-exact @seeridia/authority@${release} @seeridia/authority-vue@${release}`}</Code>
      <Code lang={lang} id="register" section={zh ? "注册插件" : "Register the plugin"} title="main.js">{`import { createApp } from 'vue'
import { SeerAuth } from '@seeridia/authority-vue'
import App from './App.vue'

createApp(App).use(SeerAuth).mount('#app')`}</Code>
    </>}
    {front === "browser" && <p>{zh ? "先放置容器" : "Create a mount point first"} <code>{'<div id="sign-in"></div>'}</code></p>}
    <Code lang={lang} id={vue ? "render" : undefined} section={vue ? (zh ? "渲染按钮" : "Render the button") : undefined}
      title={vue ? "App.vue" : title}>{snippet}</Code>
    {preview}
    <h2 id="props">{zh ? "属性" : "Properties"}</h2>
    {/* biome-ignore lint/a11y/noNoninteractiveTabindex: Keyboard users need to scroll wide tables. */}
    <section className="table-wrap" tabIndex={0} aria-label={zh ? "属性" : "Properties"}>
      <table><thead><tr><th>{zh ? "名称" : "Name"}</th><th>{zh ? "默认值" : "Default"}</th><th>{zh ? "说明" : "Description"}</th></tr></thead>
        <tbody>{[
          ["mode", "redirect", contract.embedded
            ? (zh ? "整页 redirect、弹窗 popup 或同页 embedded。" : "Use redirect, popup or embedded.")
            : (zh ? "整页 redirect 或弹窗 popup。" : "Use redirect or popup.")],
          ...(contract.embedded ? [["container", "—", zh ? "传入 HTMLElement，在该元素内显示同页登录框。默认使用对话框。" :
            "Pass an HTMLElement for an inline frame. Embedded mode opens a dialog by default."]] : []),
          ["locale", "en", zh ? "使用 zh-CN 显示中文。" : "Use zh-CN for Chinese."],
          ...(front === "react" ? [["disabled", "false", zh ? "禁止发起新的登录。" : "Prevent new sign-in attempts."]] : []),
          ["returnTo", zh ? "当前路径" : "Current path", zh ? "成功后返回的本站路径。" : "Local path after sign-in."],
          ["fallback", "true", zh ? "弹窗不可用时改为整页跳转。" : "Use redirect when the popup is unavailable."],
          ["method", "—", zh ? "整页或弹窗登录可指定 github 或 passkey。" : "Optional github or passkey for redirect and popup."],
        ].map(([name, value, description]) => <tr key={name}><td>{name}</td><td>{value}</td><td>{description}</td></tr>)}</tbody>
      </table>
    </section>
    <details className="evidence">
      <summary>{zh ? "查看类型定义" : "View type declarations"}</summary>
      <Code lang={lang} title="@seeridia/authority">{contract.login}</Code>
      <Code lang={lang} title={front === "browser" ? "@seeridia/authority" : "@seeridia/authority-" + front}>{contract[front]}</Code>
    </details>
    <div id="embedded" className="callout" data-section={zh ? "同页模式" : "Embedded mode"}><Asset name="info"/>
      <div>{contract.embedded
        ? embeddedRequirement[lang] + (zh ? "设置 SEER_FRAME_ORIGIN，登记网站来源。由登录框提供验证方式，省略 method。" :
          " Set SEER_FRAME_ORIGIN and register the parent origin. Omit method so the frame can offer available sign-in methods.")
        : (zh ? `SDK ${release} 仅支持整页和弹窗登录。要使用同页登录，请切换到 0.2.0 或更高版本。` :
          `SDK ${release} supports redirect and popup only. Switch to 0.2.0 or later for embedded sign-in.`)}</div>
    </div>
    <DocLink href={url(lang, "identity") + "?version=" + release + "#availability"}>{zh ? "检查同页登录条件" : "Check embedded sign-in availability"} <Asset name="open"/></DocLink>
    <h2 id="brand">{zh ? "品牌资源" : "Brand assets"}</h2>
    {contract.brand ? <>
      <p>{zh ? "浏览器包提供矢量标志、按钮样式与设计变量。先导入基础样式，再导入按钮样式。" : "The browser package ships a vector mark, button styles and design tokens. Load the base CSS first."}</p>
      <Code lang={lang} compact title="JavaScript">{"import '@seeridia/authority/style.css'\nimport '@seeridia/authority/brand/button.css'"}</Code>
      <a href={sdk + "/tree/v" + release + "/packages/browser/brand"}>seer.svg · tokens.json <Asset name="open"/></a>
    </> : <p>{zh ? "此版本不含品牌资源。请切换到 SDK 0.1.4 或更高版本。" : "This version has no brand assets. Choose SDK 0.1.4 or later."}</p>}
    {contract.visuals ? <VisualLibrary zh={zh}/> :
      <p id="visuals-required" data-replaces="visuals">
        {zh ? "此版本未提供主视觉。可在 SDK 版本菜单中选择 0.2.0 或更高版本查看。" :
          "This release has no background assets. Choose SDK 0.2.0 or later in the version menu to view them."}
      </p>}
  </div>;
}

export function SessionExample({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const { release } = useVersion();
  const contract = contracts[release];
  const [guest, setGuest] = useState(false);
  return <>
    <div className="endpoint" id="request" data-section={zh ? "请求" : "Request"}>
      <strong>GET</strong><code>/auth/session</code><CopyButton lang={lang} value="/auth/session" icon="path-copy"/>
    </div>
    <Code compact title="JavaScript" lang={lang}>{"const res = await fetch('/auth/session')\nconst session = await res.json()"}</Code>
    <h2 id="response">{zh ? "响应示例" : "Example response"}</h2>
    <div className="tabs">
      <button type="button" aria-pressed={!guest} onClick={() => setGuest(false)}>200　{zh ? "已登录" : "Signed in"}</button>
      <button type="button" aria-pressed={guest} onClick={() => setGuest(true)}>200　{zh ? "访客" : "Guest"}</button>
    </div>
    <div aria-live="polite"><Code title="application/json" lang={lang}>{guest ? '{\n  "status": "anonymous"\n}' :
      '{\n  "status": "authenticated",\n  "user": { "id": "user_demo_01", "displayName": "River" }\n}'}</Code></div>
    <p>{zh ? "访客的 status 为 anonymous。请求返回 200 不代表用户已登录。" : "Guests have status anonymous. Check status even when the request returns 200."}</p>
    <details className="evidence">
      <summary>{zh ? "浏览器与服务端会话类型" : "Browser and server session types"}</summary>
      <Code lang={lang} title="@seeridia/authority">{contract.session}</Code>
      <Code lang={lang} title="@seeridia/authority-server">{contract.server}</Code>
    </details>
    <h2 id="logout">{zh ? "退出" : "Sign out"}</h2>
    <p>{zh ? "向 /auth/logout 发送同源 POST 请求。返回 204 后只结束本站会话。" : "POST to /auth/logout on the same origin. A 204 ends only the site session."}</p>
    <h2 id="protected">{zh ? "受保护的资源" : "Protected resources"}</h2>
    <p>{zh ? "未登录返回 401，已登录但无权访问返回 403，暂时无法检查时返回 503。" : "Expect 401 when anonymous, 403 when denied and 503 when verification is unavailable."}</p>
  </>;
}

function PreviewPackages({ lang, version }: { lang: Lang; version: PreviewVersion }) {
  const packages = useMemo(() => previewPackages(version), [version]);
  const zh = lang === "zh";
  const { filters } = useVersion();
  const pair = selectedPair(filters);
  const adapter = pair?.back === "next" || pair?.back === "nuxt" ? pair.back : pair?.front;
  const initial = (filters.pair && packages.find(pkg => pkg.id === adapter)) || packages[0];
  const [selected, setSelected] = useState<typeof initial | undefined>(initial);
  useEffect(() => {
    function sync() {
      const value = new URLSearchParams(location.search).get("package") ?? "";
      setSelected(value ? packages.find(pkg => [pkg.id, pkg.name, pkg.spec, pkg.name.replace("@seeridia/", "")].includes(value)) : initial);
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [initial, packages]);
  const target = selected?.id === "mcp" ? "management/mcp" : ["management", "python"].includes(selected?.id ?? "")
    ? "management/sdk" : "quickstarts";
  return <div className="sdk-install" data-package={selected?.id}>
    <p className="callout warn">{previewNotice[lang]}{" "}
      <DocLink href={url(lang, "releases") + "?version=" + version + "#selected-release"}>
        {zh ? "下载与校验归档" : "Download and verify archives"}
      </DocLink>
    </p>
    {!selected && <p role="status">{zh ? `在 SDK ${version} 中找不到链接指定的包。请从下方列表中选择安装包。` : `The package in this link wasn’t found in SDK ${version}. Choose a package below.`}</p>}
    <label>{zh ? "选择安装包" : "Choose a package"}
      <select value={selected?.id ?? ""} onChange={event => {
        const pkg = packages.find(item => item.id === event.target.value);
        if (!pkg) return;
        keepPosition();
        setSelected(pkg);
        const address = new URL(location.href);
        address.searchParams.set("version", version);
        address.searchParams.set("package", pkg.id);
        history.replaceState(history.state, "", address);
      }}>
        {!selected && <option value="" disabled>{zh ? "请选择" : "Select a package"}</option>}
        {packages.map(pkg => <option key={pkg.id} value={pkg.id}>{pkg.name}</option>)}
      </select>
    </label>
    {selected && <><Code lang={lang} title={selected.spec}>{previewInstall(selected.id, "npm", version) + "\n" +
      (selected.id === "python" ? "python -m pip show seer-authority" : "npm ls " + selected.name + " --depth=0")}</Code>
    <details className="schema-details">
      <summary>{zh ? "从 GitHub Releases v" + version + " 安装" : "Install from GitHub Releases v" + version}</summary>
      <Code lang={lang} title={"GitHub Releases · v" + version}>{previewInstall(selected.id, "release", version)}</Code>
    </details>
    <DocLink href={url(lang, target) + "?version=" + version + (selected.id === "python" ? "#python" : "")}>
      {target === "management/mcp" ? (zh ? "接入 MCP" : "Connect MCP") : target === "management/sdk"
        ? (zh ? "使用管理 SDK" : "Use the management SDK") : (zh ? "快速开始" : "Quickstart")} <Asset name="right"/>
    </DocLink></>}
  </div>;
}

export function Commands({ lang, name }: { lang: Lang; name: "browser" | "python" | "cli" | "download" | "pack" }) {
  const { release, filters } = useVersion();
  const zh = lang === "zh";
  const { frameworks, frontends, modes } = contracts[release];
  const pair = selectedPair(filters);
  const [requested, setFramework] = useState("");
  useEffect(() => {
    if (name === "cli") setFramework(new URLSearchParams(location.search).get("framework") ?? "");
  }, [name]);
  const desired = requested || (filters.pair && pair?.back) || "express";
  const framework = frameworks.find(id => id === desired) ?? "";
  const preview = isPreviewVersion(release);
  if (preview && name === "browser") return <PreviewPackages key={release} lang={lang} version={release}/>;
  const front = framework === "next" ? "react" : framework === "nuxt" ? "vue"
    : filters.pair && pair?.back === framework && frontends.some(id => id === pair.front) ? pair.front : "html";
  const commands = {
    browser: `npm install --save-exact @seeridia/authority@${release}`,
    python: `${pythonInstall(release)}
python -m pip check
python -c "import fastapi, seer_authority; from importlib.metadata import version; print(version('seer-authority'))"`,
    cli: `${preview ? previewInstall("cli", "npm", release) : "npm install -D --save-exact @seeridia/create-authority@" + release}
npx create-authority init --framework ${framework}`,
    download: `gh release download v${release} --repo Seeridia/seer-sdk --dir seer-sdk/dist
(cd seer-sdk/dist && shasum -a 256 -c SHA256SUMS)`,
    pack: `git clone --branch v${release} --depth 1 https://github.com/Seeridia/seer-sdk.git
cd seer-sdk
npm ci --ignore-scripts
npm run pack
(cd dist && shasum -a 256 -c SHA256SUMS)`,
  };
  const picker = name === "cli" && <label>{zh ? "初始化框架" : "Initial framework"}　<select data-framework value={framework} onChange={e => {
    keepPosition();
    const address = new URL(location.href);
    address.searchParams.set("framework", e.target.value);
    history.replaceState(history.state, "", address);
    setFramework(e.target.value);
  }}>
    {!framework && <option disabled value="">{zh ? "请选择框架" : "Select a framework"}</option>}
    {frameworks.map(id => <option key={id}>{id}</option>)}
  </select></label>;
  if (name === "cli" && !framework) return <>
    <p className="notice" role="status">
      {zh ? `SDK ${release} 的 CLI 不支持初始化当前框架。请从下方选择 CLI 模板，或按所选组合手动配置。` :
        `The CLI for SDK ${release} cannot initialize this framework. Choose a template below or set up your selected pair manually.`}
    </p>
    {picker} <DocLink href={url(lang, "quickstarts") + "#install"}>{zh ? "手动接入" : "Manual setup"}</DocLink>
  </>;
  return <>
    {picker}
    {name === "browser" && !preview && <p className="notice">
      {zh ? `SDK ${release} 仅展示浏览器包的安装命令。管理工具自 SDK 0.3.0 起单独提供，请在版本菜单中选择与服务端匹配的版本。` :
        `SDK ${release} shows the browser installer here. For management tools, select a compatible release from SDK 0.3.0 onward in the version menu.`}
    </p>}
    <Code lang={lang} title={"SDK " + release}>{commands[name]}</Code>
    {name === "cli" && frontends.length > 0 && <>
      <p>{zh ? "若要同时生成前端示例，给 init 添加 --frontend 和 --mode。同页登录示例如下。配置服务端环境后运行第二条命令。" :
        "Add --frontend and --mode to init to include a frontend example. For embedded sign-in, run the second command after setting the server environment."}</p>
      <p><code>--frontend</code> · {frontends.join(" / ")}　<code>--mode</code> · {modes.join(" / ")}</p>
      <Code lang={lang} title={zh ? "同页登录" : "Embedded sign-in"}>{`npx create-authority init --framework ${framework} --frontend ${front} --mode embedded
npx create-authority doctor --offline --embedded`}</Code>
      <p>{embeddedRequirement[lang]} <DocLink href={url(lang, "identity") + "?version=" + release + "#availability"}>{zh ? "配置 SEER_FRAME_ORIGIN" : "Configure SEER_FRAME_ORIGIN"}</DocLink></p>
    </>}
    {name === "cli" && preview && <>
      <p>{zh ? "在受信任的本机生成 MCP 配置模板，配置令牌后再查询应用。" :
        "Generate the MCP template on a trusted device. Configure the token before listing apps."}{" "}
        <DocLink href={url(lang, "management/sdk") + "#install"}>{zh ? "核对管理服务与 CLI 版本" : "Check management server and CLI compatibility"}</DocLink></p>
      <Code lang={lang} title={"@seeridia/create-authority@" + release}>{"npx create-authority mcp config\nnpx create-authority management list-apps --limit 10"}</Code>
    </>}
    {name === "cli" && <a href={sdk + "/releases/download/v" + release + "/seeridia-create-authority-" + release + ".tgz"}>GitHub Release · CLI {release}</a>}
    {name === "python" && <a href={"https://pypi.org/project/seer-authority/" + release + "/"}>PyPI · {zh ? "预期版本" : "Expected version"} {release}</a>}
  </>;
}

export function ReleaseNotes({ lang, children }: { lang: Lang; children: ReactNode }) {
  const zh = lang === "zh";
  const { release, select } = useVersion();
  const [server, setServer] = useState(false);
  useEffect(() => {
    function sync() {
      if (location.hash === "#authority") setServer(true);
      else if (location.hash === "#selected-release" || Object.values(sdkReleases).some(note => location.hash === "#" + note.id)) setServer(false);
    }
    sync();
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  function showAuthority(active: boolean) {
    const address = new URL(location.href);
    address.hash = active ? "authority" : sdkReleases[release].id;
    history.replaceState(history.state, "", address);
    setServer(active);
  }
  function releaseHeading(version: SdkVersion) {
    const note = sdkReleases[version];
    return <h2 id={note.id}>{version}　·　{note[lang]}</h2>;
  }
  return <>
    <div className="tabs">
      <button type="button" aria-pressed={!server} onClick={() => showAuthority(false)}>SDK</button>
      <button type="button" aria-pressed={server} onClick={() => showAuthority(true)}>SEER Authority</button>
    </div>
    {server ? <>
      <h2 id="authority">SEER Authority {authorityVersion}</h2>
      <p>{zh ? "登录、个人中心和管理控制台已更新。用户可以查看各应用的退出回执，管理员可以在发布访问策略前查看影响并运行已保存的测试。" :
        "Sign-in, the account portal and the admin console have been redesigned. Users can check logout receipts for each app. Administrators can preview policy changes and run saved tests before publishing."}</p>
      <p>{zh ? "从 v0.3.0 升级时，请同时更新 Web 和网关。本版没有新增数据库迁移，也无需升级 SDK。" :
        "When upgrading from v0.3.0, update the web and gateway together. No new database migration or SDK upgrade is required."}</p>
      <p>{zh ? "管理员可以测试第三方登录连接，并选择向哪些应用开放。GitHub 沿用原有凭据、回调地址和账户绑定。Google 和通用 OIDC 默认关闭，QQ 仅预留。" :
        "Administrators can test sign-in connections and choose which applications can use them. Existing GitHub credentials, callback URLs and account links carry over. Google and generic OIDC are off by default. QQ is reserved."}</p>
      <p>{zh ? "从 v0.2.1 或更早版本升级前，请备份并在隔离环境演练迁移 0016 和配套的数据库授权。升级后，未完成的第三方授权需要重新发起。" :
        "Before upgrading from v0.2.1 or earlier, back up and rehearse migration 0016 and the matching database grants in isolation. Restart any unfinished external authorization after the upgrade."}</p>
      <p>{zh ? "SDK 0.5.0 仍是最新发布版。getConnections() 和同页面板中的第三方登录选项仅限 SDK 开发版。" :
        "SDK 0.5.0 remains the latest published version. getConnections() and the in-panel provider picker require development SDKs."}</p>
      <p>{zh ? "Linux AMD64 发行包包含 Web 和任务镜像。安装前请验证 release.json 和 SHA256SUMS 的来源证明。" :
        "The Linux AMD64 release includes web and jobs images. Verify the attestations for release.json and SHA256SUMS before installation."}</p>
      <p>{embeddedRequirement[lang]}</p>
      <a href={authority + "/releases/tag/v" + authorityVersion}>GitHub Release · {authorityVersion} <Asset name="open"/></a>
      <p><DocLink href={url(lang, "self-host") + "#verify-images"}>{zh ? "验证和安装镜像" : "Verify and install images"}</DocLink>{" · "}
        <DocLink href={url(lang, "self-host") + "#upstream-connections"}>{zh ? "配置第三方登录" : "Configure third-party sign-in"}</DocLink></p>
      <a href={authority + "/releases/tag/v0.3.0"}>{zh ? "第三方登录 · v0.3.0" : "External sign-in · v0.3.0"} <Asset name="open"/></a>{" · "}
      <a href={authority + "/releases/tag/v0.2.1"}>{zh ? "控制台接入指引 · v0.2.1" : "Console setup · v0.2.1"} <Asset name="open"/></a>{" · "}
      <a href={authority + "/releases/tag/v0.2.0"}>{zh ? "统一应用登记 · v0.2.0" : "Unified registration · v0.2.0"} <Asset name="open"/></a>{" · "}
      <a href={authority + "/releases/tag/v0.1.0"}>{zh ? "历史版 v0.1.0" : "Historical release v0.1.0"} <Asset name="open"/></a>
    </> : <>
      {releaseHeading("0.5.0")}
      <p>{zh ? "先将 SEER Authority 升级到 v0.2.0 或更高版本，再升级管理 SDK、CLI 和 MCP。旧管理服务请继续固定 0.4.1。浏览器和后端的登录与会话接口不变。" :
        "Upgrade SEER Authority to v0.2.0 or later before updating the management SDK, CLI and MCP. Keep 0.4.1 pinned for older management servers. Browser and backend sign-in and session APIs are unchanged."}</p>
      <p>{zh ? "TypeScript 和 Python 现在共用一套应用登记规则。创建应用或更换回调时只能传一个精确的 HTTPS 地址。应用详情必须包含 environment，purpose 只能是 reader 或 admin。" :
        "TypeScript and Python now use the same registration rules. Supply one exact HTTPS URL when creating an app or replacing its callback. App details require environment and a purpose of reader or admin."}</p>
      <DocLink href={url(lang, "sdk") + "?version=0.5.0#packages"}>{zh ? "安装 SDK 0.5.0" : "Install SDK 0.5.0"} <Asset name="open"/></DocLink>{" · "}
      <DocLink href={url(lang, "management/sdk") + "?version=0.5.0#registration"}>{zh ? "迁移应用登记代码" : "Migrate application registration code"} <Asset name="open"/></DocLink>
      {releaseHeading("0.4.1")}
      <p>{zh ? "仅调整前端文案。取消登录和退出当前应用的操作更明确，提示也会区分登录请求过期、访问待审核和访问被拒绝。接口和权限不变。" :
        "This patch changes only UI text. It clarifies how to cancel sign-in or sign out of the current app. Messages distinguish expired sign-in requests from pending or denied access. APIs and permissions are unchanged."}</p>
      <DocLink href={url(lang, "sdk") + "?version=0.4.1#packages"}>{zh ? "安装 SDK 0.4.1" : "Install SDK 0.4.1"} <Asset name="open"/></DocLink>
      {releaseHeading("0.4.0")}
      <p>{zh ? "同页登录支持设置布局和主题。用户可以选择分享哪些个人资料。" :
        "Choose a layout and theme for embedded sign-in. Users can select which profile details to share."}</p>
      <DocLink href={url(lang, "embedded") + "?version=0.4.0"}>{zh ? "配置同页登录" : "Set up embedded sign-in"} <Asset name="open"/></DocLink>
      {releaseHeading("0.3.0")}
      <p>{zh ? "新增 Node.js 和 Python 管理客户端、本机 MCP 服务与 CLI 管理命令。" :
        "Adds Node.js and Python management clients, a local MCP server and CLI management commands."}</p>
      <DocLink href={url(lang, "sdk") + "?version=0.3.0#packages"}>{zh ? "选择安装包" : "Choose a package"} <Asset name="open"/></DocLink>
      {releaseHeading("0.2.0")}
      <p>{zh ? "浏览器和框架按钮支持同页登录，Node.js 与 Python 后端负责确认本站会话。CLI 可生成前端示例并检查登录框配置。浏览器包新增八组横竖版 SVG。" :
        "Browser and framework buttons support embedded sign-in with Node.js and Python backends. The CLI generates frontend examples and checks frame settings. The browser package adds eight pairs of portrait and landscape SVGs."}</p>
      <p>{embeddedRequirement[lang]}</p>
      {!contracts[release].embedded && <button type="button" className="inline" onClick={() => select("0.2.0")}>{zh ? "切换到 SDK 0.2.0" : "Switch to SDK 0.2.0"}</button>}
      <DocLink href={url(lang, "identity") + "?version=0.2.0#availability"}>{zh ? "配置同页登录" : "Set up embedded sign-in"} <Asset name="open"/></DocLink>
      {releaseHeading("0.1.4")}
      <p>{zh ? "浏览器包增加官方花标、按钮样式与设计变量。原有登录方式和权限不变。" : "The browser package adds the SEER mark, button styles and tokens. Sign-in modes and access rules are unchanged."}</p>
      {contracts[release].brand ? <Code lang={lang} compact title="JavaScript">{"import '@seeridia/authority/brand/button.css'"}</Code> :
        <button type="button" className="inline" onClick={() => select("0.1.4")}>{zh ? "切换到 SDK 0.1.4" : "Switch to SDK 0.1.4"}</button>}
      <DocLink href={url(lang, "components") + "?version=0.1.4#brand"}>{zh ? "预览按钮与标志" : "Preview the button and mark"} <Asset name="open"/></DocLink>
      {releaseHeading("0.1.0")}
      <p>{zh ? "提供浏览器、Node.js、React、Vue、Svelte、Next.js、Nuxt 和 Python 示例。0.1.0 的 Python 包已通过全新环境安装。" : "Browser, Node.js, React, Vue, Svelte, Next.js, Nuxt and Python examples. The 0.1.0 Python package passed a clean install."}</p>
      <h2 id="selected-release">{zh ? "所选版本" : "Selected release"} · SDK {release}</h2>
      {isPreviewVersion(release) && <p>{previewNotice[lang]}</p>}
      <p>
        <a href={sdk + "/releases/tag/v" + release}>GitHub Release v{release}</a> · <a href={"https://pypi.org/project/seer-authority/" + release + "/"}>PyPI {release}</a>
      </p>
      {children}
    </>}
  </>;
}

export function AccessExample({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const [skip, setSkip] = useState(false);
  return <details className="evidence"><summary>{zh ? "查看模拟结果" : "View simulation"}</summary>
    <p>{zh ? "本地规则示例，假设维护人员已经通过私网与双重验证。" : "Local illustration. Assume a maintainer has passed network and two-factor checks."}</p>
    <label><input type="checkbox" checked={skip} onChange={e => setSkip(e.target.checked)}/> {zh ? "从第 1 条规则中排除示例用户" : "Exclude the sample user from rule 1"}</label>
    <p role="status">{skip ? (zh ? "已跳过第 1 条，第 2 条允许维护组访问。" : "Rule 1 was skipped. Rule 2 grants access to maintainers.") :
      (zh ? "第 1 条规则拒绝访问，后续规则不再执行。" : "Rule 1 blocks access. Evaluation stops.")}</p>
  </details>;
}

const themes = [
  ["a", "花序", "Bloom", "#1E53B0", "#99C7FF"],
  ["b", "日行", "Hills", "#266E46", "#89DC9F"],
  ["c", "星轨", "Orbit", "#283972", "#A3B5FF"],
  ["d", "拼合", "Mosaic", "#A53756", "#FFA6BB"],
  ["e", "蓝庭", "Garden", "#2466D7", "#95B7FF"],
  ["f", "晚汐", "Sunset", "#AF440F", "#FFAA7D"],
  ["g", "月门", "Moon gate", "#4945B5", "#BBB2FF"],
  ["h", "回环", "Loop", "#055B50", "#7CDCC1"],
] as const;

function VisualLibrary({ zh }: { zh: boolean }) {
  const [selected, select] = useState(0);
  const [id, name, english, light, dark] = themes[selected];
  const title = zh ? name : english;
  const portraits = prefix + "/visuals/" + id;
  return <section className="visual-library">
    <h2 id="visuals" data-replaces="visuals-required">{zh ? "主视觉" : "Backgrounds"}</h2>
    <p>{zh ? "每个主题有两种构图。竖版用于登录侧栏，横版用于页头和移动端。下载 SVG 即可使用。" :
      "Use the portrait artwork for the sign-in panel and the landscape version for banners and mobile layouts. Both are static SVGs."}</p>
    <fieldset className="visual-picker" aria-label={zh ? "选择主题" : "Choose artwork"}>
      {themes.map(([key, cn, en], index) => <button key={key} type="button" aria-pressed={index === selected}
        aria-label={key.toUpperCase() + " " + (zh ? cn : en)} onClick={() => select(index)}>
        <img src={prefix + "/visuals/" + key + "-wide.svg"} alt=""/>
      </button>)}
    </fieldset>
    <div className="visual-sample" aria-live="polite">
      <strong>{id.toUpperCase()}　{title}</strong>
      <span><i style={{ backgroundColor: light }}/>{zh ? "浅色" : "Light"} {light}</span>
      <span><i style={{ backgroundColor: dark }}/>{zh ? "深色" : "Dark"} {dark}</span>
    </div>
    <div className="visual-pair">
      {(["", "-wide"] as const).map(suffix => {
        const label = suffix ? (zh ? "横版" : "Landscape") : (zh ? "竖版" : "Portrait");
        const src = portraits + suffix + ".svg";
        return <a key={suffix} href={src} download={"seer-" + id + suffix + ".svg"}>
          <img src={src} alt={title + " · " + label}/><span>{zh ? "下载" : "Download "}{label} SVG ↓</span>
        </a>;
      })}
    </div>
    <p>{zh ? "浏览器包中的示例路径" : "Example browser package export"} <code>@seeridia/authority/brand/visuals/{id}.svg</code></p>
  </section>;
}
