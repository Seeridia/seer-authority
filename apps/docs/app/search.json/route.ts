import { isPreviewVersion, languages, previewVersion, sdkReleases, sdkVersions, type SearchItem } from "@/lib/navigation";
import { frontends, backends, matrix, backend, frontend, install, previewInstall, previewPackages, pythonInstall } from "@/lib/examples";
import contracts from "@/lib/sdk-contract.json";
import { paths, readPage } from "@/lib/source";
import { operationSearch } from "@/lib/management";

export const dynamic = "force-static";

const managementKeywords: Record<string, string> = {
  "manage#first-admin-id": "bootstrap:lookup SEER_BOOTSTRAP_USER_ID 首管 用户 ID 管理员邮箱 first admin ID verified email",
  "manage#bootstrap-admin": "bootstrap:admin bootstrap_admin issued completed cleanup-required TOTP",
  "manage#check-setup": "访问策略 应用启用 接入检查 credentials delivery access policy",
  "troubleshooting#session-check": "anonymous authenticated /auth/session session 访客 登录后",
  "troubleshooting#frame-check": "SEER_FRAME_ORIGIN iframe 嵌入来源 frame origin",
  "management#verify": "PAT Authorization Bearer SEER_URL SEER_TOKEN /api/management/v1/me",
  "management/mcp#manual": "npx @seeridia/authority-mcp stdio mcp.json mcpServers SEER_TOKEN",
  "management/sdk#list": "@seeridia/authority-management createManagement listApps ManagementError",
  "management/sdk#registration": "AppInput HostedCreateAppInput HostedUpdateAppInput redirectUris redirect_uris",
  "management/sdk#python": `seer-authority==${previewVersion} Python ManagementClient list_apps`,
  "verification#security-keys": "WebAuthn FIDO2",
  "verification#preference": "OTP TOTP",
};

export function GET() {
  const entries: SearchItem[] = [];
  for (const lang of languages) {
    const zh = lang === "zh";
    const extras = [
      ["troubleshooting", "callback", zh ? "回调地址不一致" : "Callback URL mismatch", "invalid_request", zh ? "故障排查" : "Troubleshooting"],
      ["quickstarts", "configure", zh ? "配置应用" : "Configure the app", zh ? "应用登记" : "Registration", "callback redirect_uri 回调地址 SEER_CLIENT_ID"],
      ["oidc", "", zh ? "登记已有 OIDC 应用" : "Register an OIDC client", zh ? "连接信息" : "Connection settings", "callback 回调地址"],
    ];
    for (const [slug, id, heading, title, body] of extras) {
      entries.push({ lang, slug, id, title, heading, body });
    }
    for (const version of sdkVersions) {
      const api = contracts[version];
      const title = "SDK " + version;
      function add(slug: string, id: string, heading: string, body: string) {
        entries.push({ lang, slug, id, heading, body, title, version, query: "?version=" + version });
      }
      const note = sdkReleases[version];
      entries.push({ lang, slug: "releases", id: note.id, heading: title, title: zh ? "更新日志" : "Changelog",
        body: note[lang], version, query: "?version=" + version });
      if (isPreviewVersion(version)) {
        add("releases", "selected-release", zh ? "预发布版归档" : "Prerelease archives", "GitHub Releases npm @next PyPI SHA256SUMS");
        for (const pkg of previewPackages(version)) {
          const aliases = pkg.id === "python" ? ["seer-authority[fastapi]==" + version] : [];
          entries.push({ lang, slug: "sdk", id: "packages", heading: pkg.name,
            identifiers: [pkg.name, pkg.spec, ...aliases], version, title: zh ? "安装 SDK" : "Install an SDK",
            body: [pkg.id, pkg.spec, previewInstall(pkg.id, "npm", version), previewInstall(pkg.id, "release", version), "SDK", version, pkg.id === "python" ? "PyPI" : "npm @next"].join(" "),
            query: "?version=" + version + "&package=" + pkg.id });
        }
      }
      add("components", "example", "SignInButton", [api.login, api.browser, api.react, api.vue, api.svelte,
        "React Vue Svelte mountSignIn SeerAuth login 登录按钮"].join(" "));
      add("reference", "request", "GET /auth/session", api.session + " " + api.server + " HTTP v1 会话");
      if (api.brand) add("components", "brand", zh ? "品牌资源" : "Brand assets", "tokens.json button.css seer.svg");
      if (api.visuals) add("components", "visuals", zh ? "主视觉" : "Backgrounds", "@seeridia/authority/brand/visuals/ SVG");
      if (api.embedded) add("components", "embedded", zh ? "同页登录" : "Embedded sign-in", "embedded container SignInButton");
      add("sdk", zh ? "本地诊断与初始化" : "setup-and-diagnostics", "create-authority",
        "@seeridia/create-authority@" + version + " init --framework doctor --offline CLI " + api.frameworks.join(" ") +
        (api.frontends.length ? " --frontend " + api.frontends.join(" ") + " --mode " + api.modes.join(" ") + " --embedded SEER_FRAME_ORIGIN" : ""));
    }
    for (const slug of paths) {
      const page = readPage(lang, slug);
      if (page.operation) {
        entries.push(operationSearch(lang, page.operation));
        continue;
      }
      const { title, description, structuredData } = page;
      if (slug === "quickstarts") {
        for (const pair of matrix) for (const version of sdkVersions) {
          const { front, back, status } = pair;
          const heading = frontends[front] + " + " + backends[back];
          // Index identifiers from the snippets, including optional account mapping.
          const source = status === "protocol" ? "" : [
            frontend(front, lang, back, version), ...backend(back, back !== "fastapi", true),
          ].map(([, snippet]) => snippet).join(" ");
          const identifiers = source.match(/@seeridia\/[\w/-]+|\b(?:SEER_\w+|SITE_DB_PATH|[A-Za-z]+[A-Z][a-zA-Z]+)\b/g);
          const packages = status === "protocol" ? "" : install(pair, "npm", true, version);
          const body = [front, back, ...new Set(identifiers ?? []), packages, back === "fastapi"
            ? "PyPI " + pythonInstall(version) : ""].join(" ");
          entries.push({ lang, slug, title, heading, body, version, id: "selected-guide",
            query: "?" + new URLSearchParams({ frontend: front, backend: back, version }) });
        }
      }
      for (const { id, content } of [{ id: "", content: "" }, ...structuredData.headings]) {
        const text = structuredData.contents
          .filter((part) => (part.heading ?? "") === id)
          .map((part) => part.content);
        if (!id && description) text.unshift(description);
        const keywords = managementKeywords[slug + "#" + id];
        if (keywords) text.push(keywords);
        if (slug + "#" + id === "management#environment" || slug + "#" + id === "management/sdk#install" ||
          slug + "#" + id === "management/mcp#manual") {
          text.push("mTLS PEM SEER_CLIENT_CERT_FILE SEER_CLIENT_KEY_FILE SEER_CA_FILE --cert --key --cacert");
        }
        if (slug === "releases" && ["下载和校验-sdk", "从源码打包", "download-and-verify-the-sdk", "pack-from-source"].includes(id)) {
          for (const version of sdkVersions) {
            entries.push({ lang, slug, title, id, heading: content,
              body: text.join(" "), version, query: "?version=" + version });
          }
        } else if (["availability", "frame-handoff", "embedded-host"].includes(id)) {
          for (const version of sdkVersions) {
            if (contracts[version].embedded) entries.push({ lang, slug, title, id, heading: content,
              body: text.join(" ") + " embedded SDK " + version, version, query: "?version=" + version });
          }
        } else entries.push({ lang, slug, title, id, heading: content, identifiers: keywords?.split(" "), body: text.join(" ") });
      }
    }
  }
  return Response.json(entries);
}
