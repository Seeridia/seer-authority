import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { basePath } from "../scripts/base-path.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { defaultPackageSource } from "../lib/examples.ts";

const releaseURL = "https://github.com/Seeridia/seer-sdk/releases/download/v0.5.0";
const pythonPackage = "seer-authority[fastapi]==0.5.0";
const releases = ["0.5.0", "0.4.1", "0.4.0", "0.3.0", "0.2.0", "0.1.4", "0.1.0"];
const contracts = JSON.parse(readFileSync(new URL("../lib/sdk-contract.json", import.meta.url), "utf8"));
const management = JSON.parse(readFileSync(new URL("../../../docs/contracts/management.openapi.json", import.meta.url), "utf8"));
const apiPages = new Map(Object.entries(management.paths).flatMap(([path, methods]) =>
  Object.entries(methods).filter(([, operation]) => operation.operationId).map(([method, operation]) => [
    operation.operationId === "listApps" ? "management/api" : "management/api/" + operation.operationId,
    { ...operation, method: method.toUpperCase(), path: management.servers[0].url + path },
  ])));
const jsCommand = (page) => page.locator("figure").filter({ hasText: "JavaScript · " }).locator("pre");
const sourceOption = (page, source) => page.locator(`input[name="source"][value="${source}"]`);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => { throw error; });
  page.on("response", (response) => {
    if (response.status() >= 400) throw Error(response.url() + ": " + response.status());
  });
});

test("static routes, assets, hashes and search index resolve under the build prefix", async ({ page, request, baseURL }) => {
  // This check visits both complete language trees, including one page per operation.
  test.setTimeout(120_000);
  const response = await request.get("search.json");
  expect(response.ok()).toBeTruthy();
  const index = await response.json();
  const pages = (lang) => [...new Set(index.filter((e) => e.lang === lang).map((e) => e.slug))];
  expect(pages("zh")).toEqual(pages("en"));
  expect([...apiPages.keys()]).toEqual(expect.arrayContaining([
    "management/api/updateAppOrigins", "management/api/rotateAppSecret",
    "management/api/listAppSessions", "management/api/revokeAppSession",
  ]));
  expect(pages("zh")).toHaveLength(21 + apiPages.size);
  expect(pages("zh")).toEqual(expect.arrayContaining([
    "management", "management/api", "management/mcp", "management/sdk", "management/permissions", "verification", "frameworks","examples","protect",
  ]));
  expect(Object.keys(contracts)).toEqual(releases);
  for (const lang of ["zh", "en"]) {
    const versionsFor = id => index.filter(e => e.lang === lang && e.id === id).map(e => e.version);
    expect(versionsFor("unified-registration")).toEqual(["0.5.0"]);
    expect(versionsFor("sign-in-messages")).toEqual(["0.4.1"]);
    expect(versionsFor("layout-release")).toEqual(["0.4.0"]);
    expect(versionsFor("selected-release")).toEqual(["0.5.0", "0.4.1", "0.4.0", "0.3.0"]);
    expect(versionsFor("brand")).toEqual(["0.5.0", "0.4.1", "0.4.0", "0.3.0", "0.2.0", "0.1.4"]);
    for (const id of ["embedded", "availability", "frame-handoff", "embedded-host", "visuals"]) {
      expect(versionsFor(id), id).toEqual(["0.5.0", "0.4.1", "0.4.0", "0.3.0", "0.2.0"]);
    }
    for (const entry of index.filter(e => e.lang === lang && e.version)) {
      expect(new URLSearchParams(entry.query).get("version")).toBe(entry.version);
      if (!contracts[entry.version].embedded) expect(entry.body).not.toMatch(/embedded|SEER_FRAME_ORIGIN|--frontend/);
    }
  }
  const assets = new Set();
  const seen = new Set();
  const links = [];
  for (const [file, expected] of [
    ["LICENSE", ["Apache License", "Version 2.0"]],
    ["NOTICE", ["SEER Authority"]],
    ["THIRD-PARTY.txt", ["@fontsource-variable/jetbrains-mono@", "@fontsource-variable/manrope@", "SIL OPEN FONT LICENSE"]],
  ]) {
    const url = new URL("licenses/" + file, baseURL);
    const license = await request.get(url.href);
    expect(license.status(), file).toBe(200);
    const text = await license.text();
    for (const phrase of expected) expect(text.includes(phrase), file + " missing " + phrase).toBeTruthy();
    seen.add(url.pathname);
  }
  for (const lang of ["zh", "en"]) {
    for (const slug of ["", ...pages(lang)]) {
      const path = (lang === "en" ? "en/" : "") + (slug ? slug + "/" : "");
      const url = new URL(path, baseURL);
      const result = await page.goto(url.href);
      expect(result?.status()).toBe(200);
      await expect(page.locator("html")).toHaveAttribute("lang", lang === "zh" ? "zh-CN" : "en");
      await expect(page.locator("main h1")).toHaveCount(1);
      const operation = apiPages.get(slug);
      if (operation) {
        const entry = index.find(e => e.lang === lang && e.slug === slug);
        expect(entry.title).toBe(operation.method + " " + operation.path);
        const python = operation.operationId.replace(/[A-Z]/g, c => "_" + c.toLowerCase());
        const mcpName = "seer_" + python;
        const cli = python.replaceAll("_", "-");
        expect(entry.identifiers).toEqual([operation.operationId, mcpName, python, cli, ...operation["x-scopes"]]);
        const details = await page.locator("main").evaluate(main => ({
          method: main.querySelector(".verb").textContent,
          path: main.querySelector(".method-line code").textContent,
          scopes: main.querySelector(".method-line a").textContent,
          fields: [...main.querySelectorAll(".reference-table:not(.error-table) td:first-child")].map(td => td.textContent),
          statuses: [...main.querySelectorAll(".error-table td:first-child")].map(td => td.textContent),
          clients: [...main.querySelectorAll(".response-schemas details:last-child dd")].map(dd => dd.textContent),
          curl: [...main.querySelectorAll("pre")].find(pre => pre.textContent.startsWith("curl")).textContent,
          result: JSON.parse(main.querySelector("#response + figure pre").textContent),
          responses: Object.fromEntries([...main.querySelectorAll(".response-schemas details:not(:last-child)")].map(detail => [
            detail.querySelector("summary").textContent.slice(0,3),
            [...detail.querySelectorAll("dl")].map(dl => [...dl.querySelectorAll("dt")].map(dt => dt.textContent)),
          ])),
        }));
        expect(details.method).toBe(operation.method);
        expect(details.clients).toEqual([operation.operationId, "client." + operation.operationId, "client." + python,
          "create-authority management " + cli, mcpName]);
        expect(details.path).toBe(operation.path);
        if (operation["x-scopes"].length) expect(details.scopes).toBe(operation["x-scopes"].join(" + "));
        const keys = Object.keys(operation.requestBody?.content["application/json"].schema.properties ?? {});
        expect(details.fields.sort()).toEqual([...operation.parameters.map(p => p.name), ...keys].sort());
        expect(details.statuses).toEqual(Object.keys(operation.responses).filter(s => Number(s) >= 400));
        expect(details.curl).toContain("Authorization: Bearer $SEER_TOKEN");
        expect(details.curl).not.toMatch(/--location| -L\b/);
        const write = operation.parameters.some(p => p.name === "Idempotency-Key");
        expect(details.curl.includes("?preview=true")).toBe(write);
        expect(details.curl.includes("Idempotency-Key:")).toBe(write);
        const version = operation.parameters.some(p => p.name === "If-Match")
          ? operation.operationId === "updateTests" ? 2 : 3 : null;
        expect(details.curl.match(/If-Match: "(\d+)"/)?.[1] ?? null).toEqual(version && String(version));
        expect(details.curl.includes("--data")).toBe(Boolean(operation.requestBody));
        if (write) expect(details.result).toMatchObject({ preview: true, version });
        const variants = s => s.oneOf ? s.oneOf.flatMap(variants) : [s];
        for (const [status, response] of Object.entries(operation.responses).filter(([s]) => s.startsWith("2"))) {
          const shapes = variants(response.content["application/json"].schema);
          expect(details.responses[status]).toHaveLength(shapes.length);
          for (const [i, shape] of shapes.entries()) {
            expect(details.responses[status][i]).toEqual(expect.arrayContaining(Object.keys(shape.properties)));
          }
        }
        const schema = operation.responses["200"].content["application/json"].schema;
        expect(Object.keys(details.result)).toEqual(expect.arrayContaining((schema.oneOf?.[0] ?? schema).required ?? []));
      }
      const ids = await page.locator("[id]").evaluateAll((nodes) => nodes.map((node) => node.id));
      for (const asset of await page.locator("img.asset").evaluateAll(images => images.map(img => ({
        name: img.src.split("/").pop(),
        loaded: img.naturalWidth > 0 && img.naturalHeight > 0,
        matches: !img.getClientRects().length || (Math.abs(img.getBoundingClientRect().width - img.naturalWidth) < 1 &&
          Math.abs(img.getBoundingClientRect().height - img.naturalHeight) < 1),
      })))) {
        expect(asset.loaded && asset.matches, path + " " + asset.name).toBe(true);
        assets.add(asset.name);
      }
      for (const id of ["", ...ids]) seen.add(url.pathname + (id ? "#" + id : ""));
      for (const entry of index.filter((e) => e.lang === lang && e.slug === slug && e.id)) {
        expect(ids, path + " -> " + entry.id).toContain(entry.id);
      }
      links.push(...await page.locator("a[href]:not([download])").evaluateAll((nodes) => nodes.map((node) => node.href)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(page.viewportSize().width);
      if (slug === "releases") {
        await page.goto(url.href + "#authority");
        await expect(page.locator("#authority")).toBeVisible();
        seen.add(url.pathname + "#authority");
      }
    }
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.locator(".mobile-tools .menu-open").click();
  for (const name of await page.locator("dialog img").evaluateAll(images => images.map(img => img.src.split("/").pop()))) assets.add(name);
  const icons = readdirSync(new URL("../public/design/", import.meta.url)).filter(name => name.endsWith(".svg"));
  expect(icons.filter(name => !assets.has(name))).toEqual([]);
  for (const href of new Set(links)) {
    const url = new URL(href);
    if (url.origin === new URL(baseURL).origin) {
      expect(seen.has(url.pathname + decodeURIComponent(url.hash)), href).toBeTruthy();
    } else expect(url.protocol).toBe("https:");
  }
  for (const file of ["LICENSE", "NOTICE", "THIRD-PARTY.txt"]) {
    expect(links).toContain(baseURL + "licenses/" + file);
  }
});

test("public export excludes tokens, private keys and live Figma links", () => {
  const root = new URL("../out/", import.meta.url);
  const forbidden = [
    /seer_pat_[\w-]{20,}/i, /Bearer\s+[\w.~+/-]{20,}/i, /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/,
    /\b(?:ghp_|gho_|github_pat_)[\w]{30,}/, /figma\.com\/api\/mcp\/asset\//,
  ];
  const unsafe = readdirSync(root, { recursive: true })
    .filter(file => /\.(?:html|js|json|svg|css|txt|xml)$/.test(file))
    .filter(file => {
      const contents = readFileSync(new URL(file, root), "utf8");
      return forbidden.some(pattern => pattern.test(contents));
    });
  // Report paths only. A failure must never print the matching value.
  expect(unsafe).toEqual([]);
});

test("management quickstart, OpenAPI directory, bilingual search and per-operation links", async ({ page }) => {
  await page.goto("management/");
  await expect(page.locator("main h2")).toHaveText(["创建令牌", "设置环境变量", "验证身份", "请求失败"]);
  await expect(page.locator("main pre").first()).toContainText("read -rsp");
  await expect(page.locator("main pre").nth(1)).toContainText("$SEER_URL/api/management/v1/me");
  await page.locator(".pager").getByRole("link", { name: "列出应用" }).click();
  await expect(page.locator("main h1")).toHaveText("列出应用");
  await expect(page.locator(".method-line")).toContainText("apps:read");
  await expect(page.locator("#query + .table-wrap")).toContainText("nextCursor");
  await expect(page.locator("#query + .table-wrap")).toContainText("默认 25 项");
  await page.locator(".response-schemas summary").first().click();
  await expect(page.locator(".response-schemas dl").first()).toContainText("items[].version");
  await page.getByRole("link", { name: "全部接口" }).click();
  await expect(page.locator(".directory tbody a")).toHaveCount(apiPages.size);
  await page.locator(".directory").getByRole("link", { name: "修改应用配置" }).click();
  await expect(page.locator("main h1")).toHaveText("修改应用配置");
  await page.locator("h2#body a").click();
  if (page.viewportSize().width < 890) await page.getByRole("button", { name: "打开导航" }).click();
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/en\/management\/api\/updateApp\/\?version=0\.5\.0#body$/);
  await expect(page.locator("#body")).toBeInViewport();
  await expect(page.locator("main h1")).toHaveText("Update an application");
  await expect(page.locator(".rail .sidebar a[aria-current]")).toHaveText("Update an application");
  await expect(page.locator(".rail .sidebar a").filter({ hasText: "List applications" })).toHaveAttribute("href", basePath + "/en/management/api/");
  for (const [query, destination] of [
    ["GET /api/management/v1/apps", "management/api/"],
    ["publishPolicies", "management/api/publishPolicies/"],
    ["seer_revoke_app_session", "management/api/revokeAppSession/"],
    ["rotateAppSecret", "management/api/rotateAppSecret/"],
    ["apps:rotate", "management/api/rotateAppSecret/"],
    ["seer_get_identity", "management/api/getIdentity/"],
    ["client.list_app_sessions", "management/api/listAppSessions/"],
    ["create-authority management rotate-app-secret", "management/api/rotateAppSecret/"],
    ["HostedCreateAppInput", "management/sdk/#registration"],
    ["@seeridia/authority-management", "sdk/\\?version=0\\.5\\.0&package=management#packages"],
    ["@seeridia/authority-mcp", "sdk/\\?version=0\\.5\\.0&package=mcp#packages"],
    ["WebAuthn", "verification/#security-keys"],
    ["SEER_ADMIN_ORIGIN", "self-host/#admin-origin"],
  ]) {
    await page.getByRole("button", { name: "Search docs" }).click();
    await page.locator("dialog input").fill(query);
    await expect(page.locator("#result-0")).toHaveAttribute("href", new RegExp("/en/" + destination));
    await page.keyboard.press("Escape");
  }
});

test("application changes reference the right version and keep credential delivery separate", async ({ page }) => {
  for (const lang of ["", "en/"]) {
    const api = lang + "management/api/";
    await page.goto(api + "updateAppOrigins/");
    await expect(page.locator("main pre").first()).toContainText('"origins":["https://blog.example.com"],"testVersion":2');
    await expect(page.locator('main a[href$="/api/getPolicies/"]')).toHaveCount(1);
    await page.goto(api + "rotateAppSecret/");
    await expect(page.locator(".method-line")).toContainText("apps:rotate");
    await expect(page.locator("main")).toContainText('delivery: "pending"');
    await expect(page.locator('main a[href$="/api/getApp/"]')).toHaveCount(1);
    const approval = JSON.parse(await page.locator("#response + figure pre").textContent());
    expect(approval).toEqual({ preview: true, action: "client.rotate", target: "blog", version: 3, requiresConfirmation: true });
    await page.goto(api + "listAppSessions/");
    const { items: [session] } = JSON.parse(await page.locator("#response + figure pre").textContent());
    expect(session).toMatchObject({ verified: true, userId: "demo-user", at: expect.any(String), until: expect.any(String) });
    await page.goto(api + "revokeAppSession/");
    await expect(page.locator("main pre").first()).toContainText("/apps/blog/sessions/" + session.id + "?preview=true");
    await expect(page.locator("main pre").first()).toContainText('If-Match: "' + session.version + '"');
    await expect(page.locator('main a[href$="/api/listAppSessions/"]')).toHaveCount(1);
  }
});

test("policy, group, application and session examples match the public contract", async ({ page }) => {
  for (const lang of ["", "en/"]) {
    const sample = async id => {
      await page.goto(lang + "management/api/" + id + "/?version=0.5.0");
      return JSON.parse(await page.locator("#response + figure pre").textContent());
    };
    const app = await sample("getApp");
    expect(app).toMatchObject({ environment: "production", purpose: "reader", group: null });
    await expect(page.locator("#response + figure + p")).toContainText(/environment.*purpose.*reader.*admin/);
    const group = await sample("getGroup");
    expect(group.clients[0]).toEqual({ id: expect.any(String), name: expect.any(String), enabled: expect.any(Boolean) });
    expect((await sample("listGroups")).items[0]).toEqual(group);
    const saved = await sample("getPolicies");
    expect(saved.testVersion).toBe(2);
    expect((await sample("updateTests")).version).toBe(saved.testVersion);
    await expect(page.locator("main pre").first()).toContainText('If-Match: "2"');
    const expected = page.locator("dt").filter({ hasText: "tests[].expected" }).locator("+ dd");
    await expect(expected).toContainText("allow / deny / verify");
    await expect(expected).not.toContainText("unknown");
    await sample("simulateAccess");
    await expect(page.locator(".response-schemas")).toContainText("allow / deny / verify / unknown");
    await sample("createApp");
    await expect(page.locator("#body + p")).toContainText(/scopes.*environment.*policy/);
    await expect(page.locator("#body + p")).toContainText(/一个精确的 HTTPS|one exact HTTPS/);
    const fields = page.locator("#body ~ .reference-table").first().locator("tbody tr");
    await expect(fields.filter({ hasText: "scopes" })).toContainText("openid");
    await expect(fields.filter({ hasText: "policy" })).toContainText(/reader.*null.*admin|null.*reader.*admin/);
    await expect(page.locator("main")).toContainText('delivery: "pending"');
    await sample("updateApp");
    await expect(page.locator("#body + p")).toContainText(/policy.*redirectUris/);
    await expect(page.locator("#body + p")).toContainText(/一个精确的 HTTPS|one exact HTTPS/);
    for (const id of ["updateUser", "revokeSessions", "revokeSession"]) {
      await sample(id);
      await expect(page.locator("main")).toContainText('applicationLogout: "unconfirmed"');
    }
    await page.goto(lang + "management/permissions/");
    await expect(page.locator("#effective ~ ul").first()).toContainText(/sessions:read.*sessions:revoke.*\/users\/\{id\}\/sessions/);
    await expect(page.locator("#confirm + ol")).toContainText(lang
      ? "Do not resubmit while the outcome is unknown." : "确认结果前不要重复提交。");
  }
});

test("0.5.0 registration migration and legacy management pins in both languages", async ({ page }) => {
  const main = page.locator("main");
  for (const lang of ["", "en/"]) {
    await page.goto(lang + "releases/?version=0.5.0#unified-registration");
    await expect(main.locator("#unified-registration")).toHaveText(lang
      ? "0.5.0 · Unified application registration" : "0.5.0 · 统一应用登记接口");
    await expect(main.locator("#unified-registration + p")).toContainText(/v0\.2\.0.*CLI.*MCP.*0\.4\.1/);
    await main.locator('a[href$="/management/sdk/?version=0.5.0#registration"]').click();
    await expect(main.locator("#install + p")).toContainText(/0\.5\.0.*v0\.2\.0.*0\.4\.1/);
    await expect(main.locator("#registration + p")).toContainText(/HostedCreateAppInput.*HostedUpdateAppInput.*AppInput.*ManagementClient/);
    const preview = main.locator("#registration + p + figure pre");
    await expect(preview).toContainText("const app: AppInput");
    await expect(preview).toContainText("redirectUris: ['https://blog.example.com/auth/callback']");
    await expect(preview).toContainText("purpose: 'reader', group: null");
    await expect(preview).toContainText("application: 'blog', environment: 'staging', preview: true");
    await expect(main.locator("#registration ~ ul").first().locator("li")).toContainText([
      /createApp.*\[string\]/, /updateApp.*version.*enabled/, /getApp.*environment.*purpose.*reader.*admin/,
    ]);
    await expect(main.locator("#python ~ p").filter({ hasText: "redirect_uris" })).toContainText(/preview=True.*get_app.*redirectUris/);
    await expect(main.locator("#errors ~ p").filter({ hasText: "invalid_input" })).toContainText("invalid_response");
    await main.locator('a[href$="/self-host/#registration-mode"]').click();
    await expect(main.locator("#registration-mode + p")).toContainText("SEER_REGISTRATION_MODE=restricted");
    await page.goto(lang + "management/mcp/?version=0.5.0");
    await expect(main.locator("#prepare + p")).toContainText(/0\.5\.0.*v0\.2\.0.*0\.4\.1/);
    await main.locator('a[href$="/sdk/?version=0.4.1&package=mcp#packages"]').click();
    const legacy = main.locator(".sdk-install pre").first();
    await expect(legacy).toContainText("@seeridia/authority-mcp@0.4.1");
    await expect(legacy).toContainText("@seeridia/authority-management@0.4.1");
    await expect(legacy).not.toContainText("0.5.0");
  }
});

test("MCP configuration and agent prompt copy only synthetic, offline instructions", async ({ page }) => {
  const unexpected = [];
  await page.route("**/*", route => {
    const url = new URL(route.request().url());
    if (url.hostname === "127.0.0.1" && !url.pathname.includes("/api/management/")) return route.continue();
    unexpected.push(url.pathname);
    return route.abort();
  });
  for (const lang of ["", "en/"]) {
    await page.goto(lang + "management/mcp/");
    await expect(page.locator("main")).toContainText("seer_get_identity");
    await expect(page.locator("main")).toContainText("seer_get_permissions");
    await expect(page.locator("main")).toContainText("seer_list_apps");
    await expect(page.locator("main input, main form")).toHaveCount(0);
    await expect(page.locator("button[aria-keyshortcuts]:visible")).toHaveCount(1);
    await page.locator("main figure button").click();
    const clipboard = () => page.evaluate(() => navigator.clipboard.readText());
    await expect.poll(clipboard).toBe(await page.locator("main pre").textContent());
    const config = JSON.parse(await clipboard()).mcpServers["seer-authority"];
    expect(config).toEqual({ command: "npx", args: ["-y", "@seeridia/authority-mcp@0.5.0"],
      env: { SEER_URL: "https://id.example.com", SEER_TOKEN: "<YOUR_TOKEN>" } });
    await page.locator(".agent-prompt button").click();
    await expect.poll(clipboard).toContain("stdio");
    const prompt = await clipboard();
    expect(prompt).toContain("SEER_TOKEN");
    expect(prompt).toMatch(/v0\.2\.0.*0\.4\.1/);
    expect(prompt).toContain("npx -y @seeridia/authority-mcp@0.5.0");
    expect(prompt).toContain("GitHub Releases v0.5.0");
    expect(prompt).not.toMatch(/<YOUR_TOKEN>|seer_pat_|https?:\/\/|SEER_TOKEN\s*[:=]/i);
    await page.goto(lang + "management/sdk/");
    await expect(page.locator("main")).toContainText("createManagement()");
    await expect(page.locator("main pre").nth(1)).toContainText("client.getIdentity()");
    await expect(page.locator("main pre").nth(1)).toContainText("cursor: page.nextCursor");
    await expect(page.locator("main pre").nth(2)).toContainText("version: app.version");
    await expect(page.locator("main")).toContainText("preview: true");
    await expect(page.locator("main pre").first()).toContainText("npm install --save-exact @seeridia/authority-management@0.5.0");
    await expect(page.locator("main")).toContainText("python -m pip install seer-authority==0.5.0");
    await expect(page.locator('main a[href$="/v0.5.0/seeridia-authority-management-0.5.0.tgz"]')).toHaveCount(1);
    await expect(page.locator("main")).toContainText("await client.list_apps(limit=10)");
    await expect(page.locator("#errors + p")).toContainText(lang
      ? "The request ID is requestId in Node.js and request_id in Python."
      : "请求编号在 Node.js 中为 requestId，在 Python 中为 request_id。");
    for (const path of ["management/sdk/", "management/mcp/", "management/"]) {
      await page.goto(lang + path);
      const tls = page.locator("details").filter({ hasText: "mTLS" });
      await tls.locator("summary").click();
      await expect(tls).toContainText(/SEER_CLIENT_CERT_FILE.*SEER_CLIENT_KEY_FILE.*SEER_CA_FILE/);
      await expect(tls).toContainText(/--cert.*--key.*--cacert/);
      await expect(tls).not.toContainText(/--insecure| -k\b/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
    }
    await page.goto(lang + "verification/");
    await expect(page.locator("#preference, #security-keys, #switch, #confirm, #troubleshooting")).toHaveCount(5);
  }
  expect(unexpected).toEqual([]);
});

test("search reserves space, keeps focus and recovers from an unavailable index", async ({ page }) => {
  await page.route("**/search.json", route => route.abort("failed"), { times: 1 });
  await page.goto("./");
  await page.getByRole("button", { name: "搜索文档" }).click();
  const dialog = page.getByRole("dialog");
  await expect(dialog.getByRole("alert")).toContainText("暂时无法加载搜索结果");

  const hold = Promise.withResolvers();
  await page.route("**/search.json", async route => {
    await hold.promise;
    await route.continue();
  }, { times: 1 });
  const input = dialog.getByRole("combobox");
  const list = dialog.getByRole("listbox");
  await input.fill("Vue FastAPI");
  let top;
  try {
    await dialog.getByRole("button", { name: "重新加载" }).click();
    await expect(input).toBeFocused();
    await expect(list).toHaveAttribute("aria-busy", "true");
    await expect(list.getByRole("option")).toHaveCount(0);
    await expect(dialog.getByRole("status")).toHaveText("正在加载搜索结果…");
    await expect(input).toHaveValue("Vue FastAPI");
    await input.clear();
    await page.evaluate(() => document.fonts.ready);
    top = (await input.boundingBox()).y;
  } finally {
    hold.resolve();
  }
  await expect(list.getByRole("option").first()).toBeVisible();
  await expect(list).toHaveAttribute("aria-busy", "false");
  await expect(input).toBeFocused();
  expect(Math.abs((await input.boundingBox()).y - top)).toBeLessThanOrEqual(1);
});

test("bilingual offline index handles keyboard, error codes, package names and framework pairs", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("button", { name: "搜索文档" })).toHaveAttribute("aria-keyshortcuts", "/ Control+k Meta+k");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("dialog").getByRole("combobox");
  await expect(input).toBeFocused();
  await input.fill("attempt_expired");
  await expect(page.locator("#results")).toContainText("排查登录问题");
  await input.press("ArrowDown");
  await expect(input).toHaveAttribute("aria-activedescendant", "result-1");
  await input.fill("@seeridia/authority-react");
  await expect(page.locator("#results")).toContainText("SDK");
  await input.fill("SEER_SQLITE_PATH");
  await expect(page.locator("#result-0")).toContainText("FastAPI");
  await input.fill("Vue PyPI " + pythonPackage);
  await expect(page.locator("#result-0")).toContainText("Vue + FastAPI");
  await input.fill("@seeridia/authority-next@0.2.0");
  await expect(page.locator("#result-0")).toContainText("React + Next.js");
  await input.fill("@seeridia/authority-next@0.1.4");
  await expect(page.locator("#result-0")).toHaveAttribute("href", /version=0\.1\.4#selected-guide$/);
  await input.fill("Vue FastAPI");
  await expect(page.locator("#result-0")).toContainText("Vue + FastAPI");
  await input.press("Enter");
  await expect(page.locator("main h3").first()).toHaveText("Vue + FastAPI");
  await page.getByRole("button", { name: "搜索文档" }).click();
  await page.locator("dialog input").fill("审核");
  await expect(page.locator("#results")).toContainText("审核");
  await page.keyboard.press("Escape");
  await expect(page.getByRole("dialog")).toHaveCount(0);
});

test("matrix filters, clean deep links, language switch, copy and empty state", async ({ page, context, baseURL }) => {
  await page.goto("quickstarts/?unrelated=discard&access=unexpected");
  await page.getByRole("combobox", { name: "前端", exact: true }).selectOption("react");
  await page.getByRole("combobox", { name: "后端", exact: true }).selectOption("express");
  await page.getByRole("combobox", { name: "状态", exact: true }).selectOption("simulated");
  await page.getByLabel("使用已有用户表", { exact: true }).check();
  await page.getByLabel("增强准入").check();
  await page.getByLabel("npm 精确版本").check();
  await expect(page.locator(".pairs button")).toHaveCount(1);
  await expect(jsCommand(page)).toContainText("@seeridia/authority-admission@0.5.0");
  await page.getByRole("button", { name: "复制指南链接", exact: true }).click();
  await expect(page.locator("#route-link")).toContainText("已复制");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link.startsWith(baseURL + "quickstarts/?")).toBeTruthy();
  expect(link).not.toContain("unrelated");
  expect(link).toContain("pair=react-express");
  expect(link).toContain("packages=npm");
  expect(new URL(link).hash).toBe("#selected-guide");
  const shared = await context.newPage();
  await shared.setViewportSize({ width: 375, height: 812 });
  await shared.goto(link);
  await expect(shared.locator(".pairs button")).toHaveCount(1);
  await expect(shared.getByLabel("增强准入")).toBeChecked();
  await expect(shared.getByLabel("npm 精确版本")).toBeChecked();
  await expect(shared.locator("#selected-guide h3")).toBeInViewport({ ratio: 1 });
  await shared.getByRole("button", { name: "打开导航" }).click();
  await shared.getByRole("link", { name: "English" }).click();
  await expect(shared.getByLabel("Use an existing user table", { exact: true })).toBeChecked();
  await expect(shared.getByLabel("npm exact version")).toBeChecked();
  await expect(shared.locator(".pairs button")).toHaveCount(1);
  await expect(shared.locator("main")).toContainText("createAdmission");
  await expect(shared.locator("main")).toContainText("SELECT 1 FROM site_identity");
  const figure = shared.locator("figure").filter({ hasText: "app.use(" }).first();
  await figure.getByRole("button").click();
  await expect.poll(() => shared.evaluate(() => navigator.clipboard.readText())).toBe(await figure.locator("pre").textContent());
  await shared.getByRole("combobox", { name: "Status", exact: true }).selectOption("protocol");
  await expect(shared.locator("main")).toContainText("No listed combinations");
  await shared.getByRole("button", { name: "Reset filters and options", exact: true }).click();
  await expect(shared.locator(".pairs button").first()).toBeVisible();
  await expect(shared.getByLabel("Enhanced admission")).not.toBeChecked();
  await expect(sourceOption(shared, defaultPackageSource)).toBeChecked();
});

test("verification levels, Python mapping, framework switch and protocol-only guidance", async ({ page }) => {
  await page.goto("quickstarts/?frontend=vue&backend=fastapi&identity=existing&access=enhanced");
  const selected = page.locator("#selected-guide");
  await expect(selected.getByRole("heading", { level: 3 })).toHaveText("Vue + FastAPI");
  await expect(selected).toContainText("authorize=authorize");
  await expect(selected).toContainText("SITE_DB_PATH");
  await expect(selected).not.toContainText("SERVICE_KEY");
  await expect(selected).toContainText(`python -m pip install '${pythonPackage}' uvicorn`);
  await expect(jsCommand(page)).not.toContainText("authority-server");
  await expect(page.locator("#route-link")).not.toHaveAttribute("data-query", /enhanced/);
  await selected.locator("summary").click();
  await expect(selected.locator(".notice")).toContainText("模拟身份中心");
  await expect(selected.locator("details")).toContainText("迟到回调");
  const filter = (name) => page.getByRole("combobox", { name, exact: true });
  await filter("前端").selectOption("react");
  await expect(selected).toContainText("React + FastAPI");
  await expect(selected.locator(".notice")).toContainText("仅验证了匿名页面");
  await expect(selected).toContainText("SELECT 1 FROM site_identity");
  await expect(selected).toContainText("authority-react");
  await page.getByRole("button", { name: "重置筛选和接入选项", exact: true }).click();
  await expect(page.locator(".pairs button")).toHaveCount(10);
  await filter("状态").selectOption("preview");
  await expect(page.locator(".pairs button")).toHaveCount(9);
  await filter("状态").selectOption("simulated");
  await expect(page.locator(".pairs button")).toHaveCount(5);
  await expect(page.locator(".pairs button span")).toHaveText([
    "React Express 5", "Vue FastAPI", "Svelte Fastify 5", "JavaScript Hono 4", "Vue Express 5",
  ]);
  await filter("状态").selectOption("build");
  await expect(page.locator(".pairs button")).toHaveCount(2);
  await expect(selected).toContainText("双用户会话隔离");
  await expect(selected.locator("details")).toContainText("不包含另一用户");
  await page.locator(".pairs button").filter({ hasText: "Nuxt" }).click();
  await expect(selected.locator("details")).toContainText("未验证登录后的服务端 HTML");
  await filter("状态").selectOption("lab");
  await expect(page.locator(".pairs button")).toHaveCount(1);
  await expect(selected.locator(".notice")).toContainText("Blog 和 Notes");
  await expect(selected.locator(".notice")).toContainText("仅测了匿名访问");
  await filter("状态").selectOption("anonymous");
  await expect(page.locator(".pairs button")).toHaveCount(1);
  await expect(selected).toContainText("React + FastAPI");
  await filter("状态").selectOption("protocol");
  await expect(selected.locator("pre")).toHaveCount(0);
  await expect(page.locator("#route-link")).not.toHaveAttribute("data-query", /packages=/);
  await expect(selected.getByRole("link")).toHaveAttribute("href", basePath + "/reference/");
});

test("every indexed pairing opens the intended guide or protocol boundary", async ({ page, request }) => {
  test.setTimeout(120_000);
  const index = await (await request.get("search.json")).json();
  for (const item of index.filter((row) => row.lang === "en" && row.id === "selected-guide")) {
    await page.goto("en/quickstarts/" + item.query + "#" + item.id);
    const section = page.locator("#selected-guide");
    await expect(page.locator(".pairs button")).toHaveCount(1);
    await expect(section.getByRole("heading", { level: 3 })).toHaveText(item.heading);
    await expect.poll(() => page.evaluate(() => {
      const top = document.querySelector("#selected-guide h3").getBoundingClientRect().top;
      return top >= document.querySelector("header").getBoundingClientRect().bottom && top < innerHeight;
    })).toBeTruthy();
    if ((await page.locator(".pairs button small").textContent()) === "Protocol only") {
      await expect(section.locator("pre")).toHaveCount(0);
    } else {
      await expect(sourceOption(page, defaultPackageSource)).toBeChecked();
      await expect(section).toContainText("/api/me");
      await expect(section).toContainText("popup");
      await expect(jsCommand(page)).toContainText("@seeridia/authority@" + item.version);
      if (item.heading.includes("FastAPI")) await expect(section).toContainText("seer-authority[fastapi]==" + item.version);
      await expect(section.locator(".notice")).toContainText("public preview");
      await expect(section.locator(".notice")).toContainText(/simulated issuer|anonymous access only|remains untested/);
    }
  }
});

test("published SDK channels, exact CLI, local lab and Spring instructions in both languages", async ({ page }) => {
  for (const lang of ["", "en/"]) {
    const main = page.locator("main");
    await page.goto(lang + "releases/");
    await expect(main).toContainText(lang ? "15 assets" : "15 个附件");
    await expect(main.locator("#sign-in-messages")).toHaveText(lang ? "0.4.1 · Sign-in and access messages" : "0.4.1 · 登录与访问提示");
    await expect(main.locator("#layout-release")).toHaveText(lang ? "0.4.0 · Sign-in layout and theme" : "0.4.0 · 登录布局与主题");
    await expect(main.locator("#embedded-release")).toContainText(lang ? "Embedded sign-in" : "同页登录");
    await expect(main).toContainText(lang ? "passed a clean install" : "已通过全新环境安装");
    await expect(main).toContainText("shasum -a 256 -c SHA256SUMS");
    await expect(main.locator('a[href="https://github.com/Seeridia/seer-sdk/releases/tag/v0.5.0"]')).toHaveCount(1);
    await expect(main.locator('a[href="https://pypi.org/project/seer-authority/0.5.0/"]')).toHaveCount(1);
    await main.getByRole("button", { name: "SEER Authority" }).click();
    await expect(main.locator("#authority")).toHaveText("SEER Authority 0.4.0");
    await expect(page.locator("footer")).toContainText("SEER Authority v0.4.0");
    await expect(main.locator("#authority + p")).toContainText(lang ? "logout receipts" : "退出回执");
    await expect(main).toContainText(lang ? "No new database migration" : "本版没有新增数据库迁移");
    await expect(main).toContainText(/GitHub.*Google.*OIDC.*QQ/);
    await expect(main).toContainText("0016");
    await expect(main).toContainText(/0\.5\.0.*getConnections\(\).*(开发版|development SDKs)/);
    for (const tag of ["v0.4.0", "v0.3.0", "v0.2.1", "v0.2.0", "v0.1.0"]) {
      await expect(main.locator(`a[href="https://github.com/Seeridia/seer-authority/releases/tag/${tag}"]`)).toHaveCount(1);
    }
    await page.goto(lang + "manage/");
    await main.locator('a[href$="/self-host/#admin-origin"]').click();
    await expect(main.locator("#admin-origin")).toBeInViewport();
    const admin = main.locator("#admin-origin + p");
    for (const term of ["SEER_ADMIN_ORIGIN=https://admin.example.org", "GET /.well-known/webauthn", "origins"]) {
      await expect(admin).toContainText(term);
    }
    await expect(admin.locator('a[href$="/verification/#security-keys"]')).toHaveCount(1);
    await expect(main).toContainText("git clone --branch v0.4.0 --depth 1 https://github.com/Seeridia/seer-authority.git");
    await expect(main.locator("#embedded-host + .callout")).toContainText(/v0\.2\.0.*SDK 0\.2\.0.*v0\.1\.0/);
    await expect(main.locator('a[href$="/seer-authority/tree/v0.1.0"]')).toHaveCount(1);
    await expect(main).toContainText("SEER_PRIVATE_FRAME_ORIGIN=https://login-private.example.com");
    await expect(main).toContainText("SEER_FRAME_ORIGIN=https://login-private.example.com");
    await expect(main).toContainText("releases/download/v0.4.0");
    await expect(main).toContainText("ghcr.io/seeridia/seer-authority-oss-jobs");
    for (const asset of ["release.json", "SHA256SUMS"]) {
      await expect(main).toContainText("gh attestation verify " + asset + " --repo Seeridia/seer-authority --signer-workflow Seeridia/seer-authority/.github/workflows/images.yml --source-ref refs/tags/v0.4.0 --deny-self-hosted-runners");
    }
    await expect(main).toContainText("docker load --input dist/authority/seer-authority-linux-amd64.tar.gz");
    await expect(main).toContainText("cat dist/authority/offline.env >> deploy/.env");
    await expect(main).toContainText("up -d --no-build --wait");
    await page.goto(lang + "sdk/");
    await expect(main).toContainText("npm install --save-exact @seeridia/authority@0.5.0");
    await expect(main).toContainText("@next");
    await expect(main.locator("pre").filter({ hasText: /npx create-authority init --framework express$/ })).toHaveText([
      "npm install -D --save-exact @seeridia/create-authority@0.5.0 \\",
      "  @seeridia/authority-management@0.5.0",
      "npx create-authority init --framework express",
    ].join("\n"));
    await main.getByLabel(lang ? "Initial framework" : "初始化框架").selectOption("fastapi");
    await expect(main).toContainText("npx create-authority init --framework fastapi");
    await expect(main).toContainText(`python -m pip install '${pythonPackage}' uvicorn`);
    await expect(main.locator(`a[href="${releaseURL}/seeridia-create-authority-0.5.0.tgz"]`)).toHaveCount(1);
    await page.goto(lang + "start/");
    await expect(main).toContainText("seer-blog-lab-0.1.0.tgz");
    await expect(main).toContainText("npm run build && npm run test:sso");
    await expect(main).toContainText(lang ? "simulated GitHub" : "模拟 GitHub");
    await page.goto(lang + "oidc/");
    await expect(main).toContainText("Spring Security 6.5.11");
    await expect(main).toContainText("npm run test:standard");
    await expect(main).toContainText("/login/oauth2/code/seer");
    await expect(main).toContainText(lang ? "outside this test" : "均未覆盖");
  }
});

test("Authority connections and development-only SDK features in both languages", async ({ page }) => {
  const main = page.locator("main");
  for (const lang of ["", "en/"]) {
    await page.goto(lang + "releases/#authority");
    await main.locator('a[href$="/self-host/#upstream-connections"]').click();
    await expect(main.locator("#upstream-connections")).toBeInViewport();
    const defaults = main.locator("#upstream-connections + p");
    await expect(defaults).toContainText(/v0\.3\.0.*GitHub.*Google.*OIDC/);
    await expect(defaults).toContainText(lang ? "start disabled" : "默认关闭");
    await expect(main).toContainText(lang ? "QQ is reserved and cannot be enabled" : "QQ 仅预留，无法启用");
    await expect(main).toContainText(/migrate.*0016.*grants/);
    await expect(main).toContainText("Migration blocked. 0016");
    await expect(main).toContainText(/v0\.3\.0.*v0\.4\.0.*X-Seer-Release.*releaseId/);
    await page.goto(lang + "identity/");
    await expect(main).toContainText("Authority v0.3.0");
    await page.goto(lang + "sdk/");
    const shortcuts = main.locator("p").filter({ hasText: "getConnections()" });
    await expect(shortcuts).toContainText(lang ? "Development SDKs only" : "仅限 SDK 开发版");
    await expect(shortcuts).toContainText(/v0\.3\.0.*0\.5\.0/);
    await page.goto(lang + "embedded/");
    await expect(main.locator("p").filter({ hasText: "Authority v0.3.0" })).toContainText(
      lang ? "requires development SDKs" : "仅限 SDK 开发版"
    );
  }
});

test("sign-in archives, management SDK and MCP links open the right packages in both languages", async ({ page }) => {
  const main = page.locator("main");
  const chooser = main.locator(".sdk-install");
  for (const lang of ["", "en/"]) {
    const root = basePath + "/" + lang;
    await page.goto(lang + "troubleshooting/");
    const signIn = main.locator('a[href$="#matrix"]');
    await expect(signIn).toHaveAttribute("href", root + "quickstarts/?packages=release&status=preview#matrix");
    await signIn.click();
    await expect(sourceOption(page, "release")).toBeChecked();
    await expect(jsCommand(page)).toContainText(releaseURL + "/seeridia-authority-0.5.0.tgz");
    await expect(main.locator("#verify + p")).toContainText(lang
      ? "After sign-out, /api/me should return 401 and /auth/session should return 200 with status anonymous."
      : "退出后，/api/me 应返回 401，/auth/session 应返回 200，status 为 anonymous。");

    await page.goto(lang + "troubleshooting/");
    const mcp = main.getByRole("link", { name: lang ? "MCP installation instructions" : "MCP 安装说明", exact: true });
    await expect(mcp).toHaveAttribute("href", root + "sdk/?version=0.5.0&package=mcp#packages");
    await mcp.click();
    await expect(chooser.locator("select")).toHaveValue("mcp");
    const archives = chooser.locator("details pre");
    await expect(archives).toContainText(releaseURL + "/seeridia-authority-mcp-0.5.0.tgz");
    await expect(archives).toContainText(releaseURL + "/seeridia-authority-management-0.5.0.tgz");

    const management = main.getByRole("link", { name: lang ? "install the management SDK 0.5.0" : "安装管理 SDK 0.5.0", exact: true });
    await expect(management).toHaveAttribute("href", root + "sdk/?version=0.5.0&package=management#packages");
    await management.click();
    await expect(chooser.locator("select")).toHaveValue("management");
    await expect(chooser.locator("pre").first()).toContainText("npm install --save-exact @seeridia/authority-management@0.5.0");
  }
});

test("the configured source handles reset and invalid input while explicit links keep their selection", async ({ page }) => {
  await page.goto("quickstarts/?pair=react-next&packages=unknown");
  await expect(page.locator("#selected-guide h3")).toHaveText("React + Next.js");
  await expect(sourceOption(page, defaultPackageSource)).toBeChecked();
  await expect(page.locator(".sources label").first()).toContainText("默认");
  await expect(page.locator("#route-link")).toHaveAttribute("data-query", new RegExp("packages=" + defaultPackageSource));
  await expect(page.locator("#route-link")).not.toHaveAttribute("data-query", /unknown/);
  for (const source of ["release", "local", "npm"]) {
    await sourceOption(page, source).check();
    await expect(page.locator("#route-link")).toHaveAttribute("data-query", new RegExp("packages=" + source));
    await page.reload();
    await expect(page.locator("#selected-guide h3")).toHaveText("React + Next.js");
    await expect(sourceOption(page, source)).toBeChecked();
    const expected = source === "npm" ? "@seeridia/authority-next@0.5.0"
      : (source === "release" ? releaseURL : "../seer-sdk/dist") + "/seeridia-authority-next-0.5.0.tgz";
    await expect(jsCommand(page)).toContainText(expected);
    expect(await jsCommand(page).evaluate((el) => el.scrollWidth <= el.clientWidth || getComputedStyle(el).overflowX === "auto")).toBeTruthy();
    await jsCommand(page).locator("..").getByRole("button").click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await jsCommand(page).textContent());
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  }
  await expect(page.locator("#selected-guide")).toContainText("npm 命令将所选 SDK 包固定到 0.5.0");
  await page.goto("en/quickstarts/?packages=release&pair=vue-nuxt#selected-guide");
  await expect(page.getByRole("radio", { name: "GitHub Release" })).toBeChecked();
  await expect(jsCommand(page)).toContainText(releaseURL + "/seeridia-authority-nuxt-0.5.0.tgz");
  await page.getByRole("button", { name: "Reset filters and options", exact: true }).click();
  await expect(sourceOption(page, defaultPackageSource)).toBeChecked();
  await expect(page).toHaveURL(new RegExp(basePath + "/en/quickstarts/$"));
});

test("all nine guides install matched npm, Release and local packages, with Python from PyPI", async ({ page }) => {
  const pairs = {
    "react-express": ["react", "server"],
    "browser-node": ["server"],
    "react-next": ["react", "server", "next"],
    "vue-fastapi": ["vue"],
    "vue-nuxt": ["vue", "server", "nuxt"],
    "svelte-fastify": ["svelte", "server"],
    "browser-hono": ["server"],
    "vue-express": ["vue", "server"],
    "react-fastapi": ["react"],
  };
  for (const [pair, suffixes] of Object.entries(pairs)) {
    const python = pair.endsWith("-fastapi");
    await page.goto("en/quickstarts/?pair=" + pair + "&packages=npm");
    await expect(page.locator("#route-link")).toHaveAttribute("data-query", new RegExp("pair=" + pair));
    await expect(page.getByRole("radio", { name: "npm exact version" })).toBeChecked();
    await expect(page.locator("#selected-guide")).toContainText("The npm command pins the SDK packages for your stack to 0.5.0");
    const deps = ["authority", ...suffixes.map((name) => "authority-" + name)];
    const command = jsCommand(page);
    const npmArgs = () => command.evaluate((el) => el.textContent.match(/@seeridia\/\S+/g));
    await expect(command).toContainText("npm install --save-exact");
    expect(await npmArgs(), pair).toEqual(deps.map((name) => `@seeridia/${name}@0.5.0`));
    await expect(command).not.toContainText(".tgz");
    if (python) {
      await expect(page.getByLabel("Enhanced admission")).toHaveCount(0);
      await expect(command).not.toContainText("pg@");
    } else {
      await page.getByLabel("Enhanced admission").check();
      deps.splice(deps.indexOf("authority-server") + 1, 0, "authority-admission");
      expect(await npmArgs(), pair).toEqual(deps.map((name) => `@seeridia/${name}@0.5.0`));
    }
    for (const [source, path] of [["release", releaseURL], ["local", "../seer-sdk/dist"]]) {
      await sourceOption(page, source).check();
      const archives = await command.evaluate((el) => el.textContent.match(/\S+\.tgz/g));
      expect(archives, pair).toEqual(deps.map((name) => `${path}/seeridia-${name}-0.5.0.tgz`));
      await expect(command).not.toContainText("@seeridia/");
      if (python) {
        const pip = page.locator("figure").filter({ hasText: "Python · PyPI" }).locator("pre");
        await expect(pip).toHaveText(`python -m pip install '${pythonPackage}' uvicorn`);
        expect(await pip.evaluate((el) => el.scrollWidth <= el.clientWidth || getComputedStyle(el).overflowX === "auto")).toBeTruthy();
      }
    }
  }
});

test("mobile menu, component demos and persistent theme", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("en/");
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("button", { name: "Use dark mode" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Sign-in components" }).click();
  await expect(page).toHaveURL(new RegExp(basePath + "/en/components/$"));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  for (const [label, snippet] of [["React", "authority-react"], ["Vue", "authority-vue"], ["Svelte", "authority-svelte"], ["JavaScript", "mountSignIn"]]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.locator("[data-front]")).toContainText(snippet);
  }
  await page.locator(".preview select").selectOption("review");
  await expect(page.getByRole("status")).toContainText("DEMO-01");
  await page.getByRole("button", { name: "Search docs" }).click();
  await expect(page.locator(".search-input input")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Search docs" })).toBeFocused();
});

test("WCAG automated checks for both themes and main interaction surfaces", async ({ page }) => {
  test.setTimeout(120_000);
  for (const path of ["./", "quickstarts/", "components/", "en/sdk/", "self-host/", "management/",
    "management/api/", "en/management/api/updateApp/", "management/permissions/", "management/mcp/", "en/management/sdk/", "verification/",
    "sdk/?version=0.5.0&package=management", "en/quickstarts/?version=0.5.0&pair=vue-fastapi"]) {
    await page.goto(path);
    if (path.includes("management/api/")) await page.locator("details.schema-details").first().locator("summary").click();
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => document.documentElement.dataset.theme = value, theme);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]), path + theme).toEqual([]);
    }
  }
});

test("hosted console tutorials keep redirect mode and leave direct visits on popup", async ({ page }) => {
  for (const lang of ["", "en/"]) {
    const guide = lang + "quickstarts/?pair=vue-fastapi";
    for (const version of ["0.5.0", "0.3.0"]) {
      await page.goto(guide + "&version=" + version + "&mode=redirect");
      await expect(page.locator("#selected-guide")).toContainText('mode="redirect"');
      await expect(page.locator("#route-link")).toHaveAttribute("data-query", /mode=redirect/);
      await expect(page.locator("#environment")).not.toContainText("SEER_FRAME_ORIGIN");
    }
    await page.goto(guide);
    await expect(page.locator("#selected-guide")).toContainText('mode="popup"');
  }
});

test("version selection updates commands, shared links and available brand imports", async ({ page }) => {
  await page.goto("quickstarts/?pair=react-express");
  await page.getByLabel("同页登录", { exact: true }).check();
  await expect(page.locator("#environment")).toContainText("SEER_FRAME_ORIGIN=https://login.example.com");
  await expect(page.locator("#selected-guide")).toContainText('mode="embedded"');
  await expect(page.locator("#route-link")).toHaveAttribute("data-query", /mode=embedded/);
  await page.reload();
  await expect(page.getByLabel("同页登录", { exact: true })).toBeChecked();
  const narrow = page.viewportSize().width < 890;
  const openMenu = () => page.locator(".mobile-tools .menu-open").click();
  if (narrow) await openMenu();
  const versions = page.getByRole("combobox", { name: "SDK 版本" });
  await expect(versions).toHaveValue("0.5.0");
  await expect(versions.locator("option")).toHaveText(releases);
  await versions.selectOption("0.1.4");
  await expect(page.locator("#selected-guide")).toContainText('mode="popup"');
  await expect(page.locator("#selected-guide")).toContainText("/brand/button.css");
  await expect(page.locator("#environment")).not.toContainText("SEER_FRAME_ORIGIN");
  await expect(page.locator("#route-link")).not.toHaveAttribute("data-query", /mode=/);
  await expect(page).not.toHaveURL(/mode=embedded/);
  await versions.selectOption("0.1.0");
  if (narrow) await page.keyboard.press("Escape");
  await expect(jsCommand(page)).toContainText("@seeridia/authority-server@0.1.0");
  await expect(page.locator("#selected-guide")).not.toContainText("/brand/button.css");
  await page.locator(".tabs button").filter({ hasText: "FastAPI" }).click();
  await expect(page.locator("#selected-guide")).toContainText("seer-authority[fastapi]==0.1.0");
  await expect(page.locator("#route-link")).toHaveAttribute("data-query", /version=0.1.0/);
  await page.goto("components/?frontend=vue");
  await expect(page.locator("h1")).toContainText("Vue");
  await expect(page.locator("[data-front]")).toContainText("use(SeerAuth)");
  await expect(page.locator("[data-front] pre").first()).toContainText("authority-vue@0.1.0");
  expect(await page.locator("pre").filter({ hasText: "/brand/button.css" }).count()).toBe(0);
  await expect(page.locator("#embedded")).toContainText("SDK 0.1.0 仅支持整页和弹窗登录");
  await page.goto("releases/");
  await expect(page.getByRole("button", { name: "切换到 SDK 0.1.4" })).toBeVisible();
  await page.getByRole("button", { name: "切换到 SDK 0.1.4" }).click();
  await expect(page.locator("pre").first()).toContainText("/brand/button.css");
  await page.goto("quickstarts/");
  await expect(page.locator("h1 .wide")).toContainText("FastAPI");
  await expect(jsCommand(page)).toContainText("@seeridia/authority-react@0.1.4");
});

test("0.5.0 indexes every SDK package and pins registry versions with matching release archives in both languages", async ({ page, request }) => {
  test.setTimeout(120_000);
  const index = await (await request.get("search.json")).json();
  const preview = contracts["0.5.0"];
  expect(Object.keys(preview.packages).sort()).toEqual([
    "admission", "browser", "cli", "management", "mcp", "next", "nuxt", "react", "server", "svelte", "vue",
  ]);
  for (const id of [...apiPages.values()].map(op => op.operationId)) expect(preview.management).toContain("  " + id + "(");
  for (const lang of ["zh", "en"]) {
    const dir = lang === "zh" ? "" : "en/";
    const packages = index.filter(e => e.lang === lang && e.slug === "sdk" && e.id === "packages" && e.version === "0.5.0");
    expect(packages).toHaveLength(12);
    await page.goto(dir + "sdk/?version=0.2.0");
    for (const entry of packages) {
      const id = new URLSearchParams(entry.query).get("package");
      const pkg = preview.packages[id];
      const spec = id === "python" ? "seer-authority==0.5.0" : pkg.name + "@0.5.0";
      await page.locator("button[aria-keyshortcuts]:visible").click();
      await page.locator("dialog input").fill(spec);
      await expect(page.locator("#result-0")).toHaveAttribute("href", basePath + "/" + dir + "sdk/" + entry.query + "#packages");
      await page.keyboard.press("Enter");
      const chooser = page.locator(".sdk-install");
      await expect(chooser.locator("select")).toHaveValue(id);
      await expect(chooser.locator("figcaption").first()).toContainText(spec);
      await expect(chooser).toContainText("@next");
      const archive = chooser.locator("details pre");
      const install = chooser.locator("pre").first();
      await expect(install).toContainText(pkg ? "npm ls " + pkg.name + " --depth=0" : "python -m pip show seer-authority");
      if (pkg) {
        for (const name of [pkg.name, ...pkg.dependencies]) {
          await expect(install).toContainText(name + "@0.5.0");
          await expect(archive).toContainText(releaseURL + "/" + name.slice(1).replace("/", "-") + "-0.5.0.tgz");
        }
      } else {
        await expect(install).toContainText("python -m pip install seer-authority==0.5.0");
        await expect(archive).toContainText(releaseURL + "/seer_authority-0.5.0-py3-none-any.whl");
      }
      await expect(install).not.toContainText(/0\.2\.0|github\.com|pypi\.org/);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
    }
    await page.goto(dir + "sdk/?version=0.5.0&package=unsupported#packages");
    await expect(page.locator(".sdk-install [role=status]")).toBeVisible();
    await expect(page.locator(".sdk-install pre")).toHaveCount(0);
    await page.locator(".sdk-install select").selectOption("mcp");
    await expect(page.locator(".sdk-install figcaption").first()).toContainText("@seeridia/authority-mcp@0.5.0");
    await page.locator('.sdk-install a[href*="selected-release"]').click();
    await expect(page).toHaveURL(new RegExp("/" + dir + "releases/\\?version=0\\.5\\.0#selected-release$"));
    await expect(page.locator("#selected-release")).toContainText("0.5.0");
    await expect(page.locator("main")).toContainText("npm run pack");
    await expect(page.locator("main")).toContainText("gh release download v0.5.0");
    await expect(page.locator('main a[href$="/releases/tag/v0.5.0"]')).toHaveCount(1);
    await expect(page.locator('main a[href$="/project/seer-authority/0.5.0/"]')).toHaveCount(1);
  }
});

test("0.5.0 survives language changes, copied links, navigation without storage and old version switches", async ({ page }) => {
  await page.addInitScript(() => { Storage.prototype.getItem = () => null; });
  const mobile = page.viewportSize().width < 890;
  const menu = async () => { if (mobile) await page.locator(".mobile-tools .menu-open").click(); };
  for (const version of ["0.4.1", "0.4.0", "0.3.0"]) {
    await page.goto(`sdk/?version=${version}&package=management#packages`);
    await expect(page.locator(".sdk-install pre").first()).toContainText("@seeridia/authority-management@" + version);
    await expect(page.locator(".sdk-install details pre")).toContainText(`/download/v${version}/seeridia-authority-management-${version}.tgz`);
  }
  await page.goto("sdk/?version=0.5.0&package=next#packages");
  await expect(page.locator(".sdk-install select")).toHaveValue("next");
  await expect(page.locator(".sdk-install pre").first()).toContainText("@seeridia/authority@0.5.0");
  await page.locator(".sdk-install select").selectOption("mcp");
  await expect(page).toHaveURL(/version=0\.5\.0&package=mcp#packages$/);
  await menu();
  if (mobile) await page.locator(".mobile-outline summary").click();
  await page.getByRole("button", { name: "复制页面链接" }).click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toContain("version=0.5.0&package=mcp#packages");
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.locator(".sdk-install select")).toHaveValue("mcp");
  await page.locator(".sdk-install").getByRole("link", { name: "Connect MCP" }).click();
  await expect(page).toHaveURL(/en\/management\/mcp\/\?version=0\.5\.0$/);
  await menu();
  const sidebar = page.locator(mobile ? "dialog .sidebar" : ".rail .sidebar");
  await sidebar.getByRole("link", { name: "Quickstart", exact: true }).click();
  await expect(page).toHaveURL(/en\/quickstarts\/$/);
  await expect(jsCommand(page)).toContainText("@seeridia/authority-react@0.5.0");
  await expect(page.locator("#route-link")).toHaveAttribute("data-query", /packages=npm.*version=0\.5\.0/);
  await sourceOption(page, "release").check();
  await expect(jsCommand(page)).toContainText(releaseURL + "/seeridia-authority-react-0.5.0.tgz");
  await sourceOption(page, "npm").check();
  await expect(jsCommand(page)).toContainText("@seeridia/authority-react@0.5.0");
  await menu();
  const versions = page.getByRole("combobox", { name: "SDK version" });
  await versions.selectOption("0.1.0");
  await expect(jsCommand(page)).toContainText("@seeridia/authority-react@0.1.0");
  await versions.selectOption("0.5.0");
  await expect(jsCommand(page)).toContainText("@seeridia/authority-react@0.5.0");
  await page.goto("en/sdk/?version=unsupported");
  await expect(page.getByRole("status").filter({ hasText: "requested SDK version" })).toContainText("SDK 0.5.0");
  await page.goto("en/sdk/?version=0.5.0");
  await expect(page.locator(".sdk-install")).toContainText("npm ls @seeridia/authority --depth=0");
  await expect(page.getByText("No documentation is available", { exact: false })).toHaveCount(0);
});

test("SDK declarations, frame configuration and CLI options follow the selected version", async ({ page }) => {
  test.setTimeout(120_000);
  const main = page.locator("main");
  for (const version of releases) {
    const api = contracts[version];
    const embedded = ["0.5.0", "0.4.1", "0.4.0", "0.3.0", "0.2.0"].includes(version);
    const query = "?version=" + version;
    expect(api.embedded).toBe(embedded);
    expect(api.brand).toBe(version !== "0.1.0");
    expect(api.visuals).toBe(embedded);
    await page.goto("en/components/" + query);
    await expect(main.locator(".evidence pre").first()).toHaveText(api.login);
    for (const [front, label] of Object.entries({ react: "React", vue: "Vue", svelte: "Svelte", browser: "JavaScript" })) {
      await main.getByRole("button", { name: label, exact: true }).click();
      await expect(main.locator(".evidence pre").last()).toHaveText(api[front]);
      const sample = main.locator("[data-front] > figure pre").filter({ hasText: /<SignInButton |mountSignIn\(host/ });
      await expect(sample).toContainText(embedded ? /mode[:= ]+['"]embedded/ : /mode[:= ]+['"]popup/);
      expect((await sample.textContent()).includes("/brand/button.css")).toBe(api.brand);
    }
    await expect(main.locator("#visuals")).toHaveCount(embedded ? 1 : 0);
    await expect(main.locator("table").getByText("container", { exact: true })).toHaveCount(embedded ? 1 : 0);
    if (!embedded) await expect(main.locator("pre").filter({ hasText: /embedded|container\?:/ })).toHaveCount(0);

    await page.goto("en/sdk/" + query);
    const cli = main.locator("pre").filter({ hasText: /npx create-authority init --framework express$/ });
    await expect(cli).toContainText("@seeridia/create-authority@" + version);
    if (api.packages) await expect(cli).toContainText("@seeridia/authority-management@" + version);
    await expect(main).toContainText("seer-authority[fastapi]==" + version);
    const frameworks = main.getByLabel("Initial framework");
    await expect(frameworks.locator("option")).toHaveText(api.frameworks);
    if (embedded) await expect(main).toContainText(api.modes.join(" / "));
    await frameworks.selectOption("nuxt");
    await expect(main).toContainText("init --framework nuxt");
    if (embedded) {
      await expect(main).toContainText("--framework nuxt --frontend vue --mode embedded");
      await expect(main).toContainText("doctor --offline --embedded");
    } else await expect(main).not.toContainText(/--frontend|--mode|--embedded|SEER_FRAME_ORIGIN/);

    for (const lang of ["", "en/"]) {
      await page.goto(lang + "identity/" + query + "#availability");
      await expect(main.locator("#availability")).toBeVisible();
      await expect(main).toContainText("SDK 0.2.0");
      await expect(main).toContainText("v0.2.0");
      await expect(main).toContainText("v0.1.0");
      await expect(main.locator("pre").filter({ hasText: "mode: 'embedded'" })).toHaveCount(embedded ? 1 : 0);
      await page.goto(lang + "reference/" + query);
      for (const route of api.routes) await expect(main.locator("table").first()).toContainText(route);
      await expect(main.locator(".evidence pre")).toHaveText([api.session, api.server]);
      await expect(main.locator("#frame-handoff")).toHaveCount(embedded ? 1 : 0);
      if (embedded) await expect(main).toContainText("seer:ready");
      else await expect(main).not.toContainText(/mode=embedded|seer:ready/);
    }
  }
});

test("empty search, keyboard restoration and callback section navigation", async ({ page }) => {
  await page.goto("quickstarts/#server");
  await expect(page.locator("#server")).toBeInViewport();
  const start = await page.evaluate(() => scrollY);
  await expect(page.getByRole("button", { name: "搜索文档" })).toHaveAttribute("aria-keyshortcuts", "/ Control+k Meta+k");
  await page.keyboard.press("Meta+k");
  const query = page.locator("dialog input");
  await query.fill("跨设备授权");
  await expect(page.locator(".empty")).toContainText("没有找到相关内容");
  await page.keyboard.press("Escape");
  expect(await page.evaluate(() => scrollY)).toBe(start);
  await page.keyboard.press("Control+k");
  await expect(query).toHaveValue("跨设备授权");
  await page.getByRole("button", { name: "清空搜索" }).click();
  await expect(query).toBeFocused();
  await expect(query).toHaveValue("");
  await query.fill("回调地址");
  await expect(page.locator("#result-0")).toContainText("回调地址不一致");
  await query.press("Enter");
  await expect(page).toHaveURL(/troubleshooting\/#callback$/);
  await expect(page.locator("#callback")).toBeInViewport();
});

test("session responses are labeled examples and never request authentication", async ({ page }) => {
  const calls = [];
  page.on("request", r => { if (new URL(r.url()).pathname.includes("/auth/")) calls.push(r.url()); });
  await page.goto("reference/");
  const response = page.locator(".code").filter({ hasText: "application/json" }).locator("pre");
  await page.locator(".tabs button").last().click();
  expect(JSON.parse(await response.textContent())).toEqual({ status: "anonymous" });
  await page.locator(".tabs button").first().click();
  expect(JSON.parse(await response.textContent()).status).toBe("authenticated");
  await page.locator(".endpoint button").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe("/auth/session");
  await page.goto("components/");
  await page.locator(".sign").click();
  await expect(page.locator(".sign")).toContainText("取消");
  await page.locator(".sign").click();
  await expect(page.locator(".sign")).toContainText("使用 SEER 登录");
  await expect(page.locator("[data-front] pre").first()).toContainText('mode="embedded"');
  await page.goto("access/");
  await page.locator(".evidence summary").click();
  await page.locator(".evidence input").check();
  await expect(page.getByRole("status")).toContainText("第 2 条允许");
  expect(calls).toEqual([]);
});

test("mobile reading, section menu and complete clipboard for long lines", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("quickstarts/?pair=react-express");
  const command = jsCommand(page);
  await expect(command).toBeInViewport();
  const scrollable = await command.evaluate(el => {
    el.scrollLeft = el.scrollWidth;
    return el.scrollLeft > 0;
  });
  expect(scrollable).toBe(true);
  await command.locator("..").getByRole("button").click();
  await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await command.textContent());
  await page.locator(".mobile-reading a").click();
  await expect(page.locator("#environment")).toBeInViewport();
  await page.locator(".mobile-tools .menu-open").click();
  await page.locator(".mobile-outline summary").click();
  await page.locator('.mobile-outline a[href="#button"]').click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(page.locator("#button")).toBeInViewport();
});

test("Vue setup anchors and changelog tabs survive shared links at tablet width", async ({ page }) => {
  await page.setViewportSize({ width: 960, height: 820 });
  await page.goto("./");
  await page.getByRole("link", { name: "Vue", exact: true }).click();
  await expect(page.locator("h1")).toContainText("Vue");
  await expect(page.locator("#install")).toContainText("@seeridia/authority-vue@0.5.0");
  await page.locator('.toc a[href="#register"]').click();
  await expect(page.locator("#register")).toBeInViewport();
  await page.locator(".toc .link-copy").click();
  const vue = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(vue).searchParams.get("frontend")).toBe("vue");
  expect(new URL(vue).hash).toBe("#register");
  await page.goto("components/");
  await expect(page.locator("#render")).toContainText("SignInButton");
  await page.goto(vue);
  await expect(page.locator("#register")).toBeInViewport();
  await expect(page.locator("#register")).toContainText("use(SeerAuth)");
  await page.goto("releases/");
  await page.locator(".tabs button").last().click();
  await expect(page.locator("#authority")).toBeVisible();
  await expect(page.locator("pre")).toHaveCount(0);
  await page.locator(".toc .link-copy").click();
  const note = await page.evaluate(() => navigator.clipboard.readText());
  expect(new URL(note).hash).toBe("#authority");
  await page.goto(note);
  await page.reload();
  await expect(page.locator("#authority")).toBeVisible();
  await page.locator(".tabs button").first().click();
  await expect(page).toHaveURL(/#unified-registration$/);
  await expect(page.locator("#unified-registration")).toContainText("0.5.0");
  await page.goto("releases/?version=0.4.1#authority");
  await expect(page.locator("#authority")).toBeVisible();
  await page.locator(".tabs button").first().click();
  await expect(page).toHaveURL(/#sign-in-messages$/);
  await expect(page.locator("#sign-in-messages")).toContainText("0.4.1");
  await expect(page.locator("#brand-kit")).toBeVisible();
  await expect(page.locator("pre").first()).toContainText("button.css");
});

test("each background has its own downloadable portrait and landscape SVG", async ({ page, request }) => {
  await page.goto("components/");
  const picker = page.locator(".visual-picker button");
  await expect(picker).toHaveCount(8);
  for (const [i, name] of Array.from("abcdefgh").entries()) {
    await picker.nth(i).click();
    await expect(picker.nth(i)).toHaveAttribute("aria-pressed","true");
    const links = page.locator(".visual-pair a[download]");
    await expect(links).toHaveCount(2);
    for (const [index, suffix] of ["", "-wide"].entries()) {
      const href = basePath + "/visuals/" + name + suffix + ".svg";
      await expect(links.nth(index)).toHaveAttribute("href", href);
      const res = await request.get(href);
      expect(res.ok()).toBeTruthy();
      const svg = await res.text();
      expect(svg).toContain(suffix ? 'viewBox="0 0 1440 810"' : 'viewBox="0 0 734 1056"');
      expect(svg).not.toMatch(/<(image|animate|script)|data:image/i);
    }
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBeTruthy();
  }
});

test("Blog demo, optional profile, focus and embedded tutorial", async ({page}) => {
  await page.goto("./")
  await expect.poll(()=>page.locator(".resources img").evaluateAll(imgs=>imgs.length > 0 && imgs.every(img=>img.naturalWidth>0))).toBeTruthy()
  const stage=page.locator(".demo-panel")
  const start=stage.getByRole("button",{name:"使用 SEER 登录"})
  await start.click()
  await stage.getByRole("button",{name:"选择要分享的资料",exact:true}).click()
  await expect(stage.getByRole("switch")).not.toBeChecked()
  await page.keyboard.press("Escape")
  await expect(start).toBeFocused()
  await start.click()
  await stage.getByRole("button",{name:"选择要分享的资料",exact:true}).click()
  await stage.getByRole("switch").check()
  await stage.getByRole("button",{name:"允许并继续"}).click()
  await expect(stage).toContainText("草稿已恢复")
  await stage.getByText("重新演示",{exact:true}).click()
  await stage.getByRole("link",{name:"同页登录指南",exact:true}).click()
  await expect(page.locator("main")).toContainText("SEER_FRAME_ORIGIN")
  await expect(page.getByRole("button",{name:"搜索文档"})).toBeEnabled()
  await page.keyboard.press("/")
  await expect(page.locator("dialog input")).toBeFocused()
  await page.keyboard.press("Escape")
  await page.goto("en/components/")
  await page.getByRole("button",{name:"Phone",exact:true}).click()
  await page.getByRole("button",{name:"Borderless"}).click()
  await page.locator(".play-controls select").last().selectOption("1")
  await expect(stage).toContainText("Can't access Blog")
  expect(await page.evaluate(()=>document.documentElement.scrollWidth<=innerWidth)).toBeTruthy()
})

test("examples, access guidance and framework picker",async({page})=>{
 await page.goto("./")
 await page.getByRole("link",{name:"项目示例",exact:true}).click()
 await page.getByRole("button",{name:"访问控制",exact:true}).click()
 await expect(page.locator(".project-list a")).toHaveCount(2)
 await page.locator(".project-list a").first().click()
 await expect(page.locator("main")).toContainText("503")
 await page.goto("frameworks/")
 await page.getByRole("button",{name:"Vue",exact:true}).click()
 await page.getByRole("button",{name:"Nuxt 4"}).click()
 await expect(page.locator(".stack-result code")).toContainText("@seeridia/authority-nuxt@")
 await page.locator(".stack-result .primary").click()
 await expect(page).toHaveURL(/pair=vue-nuxt/)
 if(await page.locator(".tools").isVisible()){
   await page.getByRole("button",{name:"文档设置"}).click()
   await expect(page.locator(".reading-options")).toContainText("外观")
   await page.keyboard.press("Escape")
 }
})

test("Vue and FastAPI keep the same commands, locale, version and reading section without storage", async ({ page }) => {
  await page.addInitScript(() => { Storage.prototype.getItem = () => null; });
  const mobile = page.viewportSize().width < 890;
  const menu = async () => { if (mobile) await page.locator(".mobile-tools .menu-open").click(); };
  await page.goto("frameworks/?version=0.4.1");
  await page.getByRole("button", { name: "Vue", exact: true }).click();
  await page.getByRole("button", { name: "FastAPI", exact: true }).click();
  const result = page.locator(".stack-result");
  const command = await result.locator("pre").textContent();
  expect(command).toContain("@seeridia/authority-vue@0.4.1");
  expect(command).toContain("seer-authority[fastapi]==0.4.1");
  expect(command).not.toContain("authority-react");
  await result.getByRole("link", { name: "同页登录指南" }).click();
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + FastAPI");
  const packages = page.locator("#install").locator("..").locator("pre");
  await expect(packages).toHaveCount(2);
  expect((await packages.allTextContents()).join("\n")).toBe(command);
  const tabs = page.locator(".stack-tabs");
  await tabs.getByRole("button", { name: /Express/ }).click();
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + Express 5");
  await expect(jsCommand(page)).toContainText("@seeridia/authority-vue@0.4.1");
  await tabs.getByRole("button", { name: /FastAPI/ }).click();
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + FastAPI");
  await expect(page.locator("#button").locator("..")).toContainText('mode="embedded"');
  await page.evaluate(() => { location.hash = "configure"; });
  await expect(page.locator("#configure")).toBeInViewport();
  await menu();
  await page.getByRole("combobox", { name: "SDK 版本" }).selectOption("0.3.0");
  await expect(page.locator("#configure")).toBeInViewport();
  await page.getByRole("link", { name: "English" }).click();
  await expect(page.locator("#configure")).toBeInViewport();
  const url = new URL(page.url());
  expect(url.pathname).toBe(basePath + "/en/quickstarts/");
  expect(url.hash).toBe("#configure");
  expect(Object.fromEntries(url.searchParams)).toMatchObject({
    pair: "vue-fastapi", version: "0.3.0", mode: "embedded",
  });
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + FastAPI");
  await expect(jsCommand(page)).toContainText("@seeridia/authority-vue@0.3.0");
  await expect(page.locator("#environment")).toContainText("SEER_FRAME_ORIGIN");
  await page.locator("main").getByRole("link", { name: "Review the setup checklist" }).click();
  await expect(page.locator("#check-setup")).toBeInViewport();
  await menu();
  const sidebar = page.locator(mobile ? "dialog .sidebar" : ".rail .sidebar");
  await sidebar.getByRole("link", { name: "Quickstart", exact: true }).click();
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + FastAPI");
  await expect(page.getByLabel("Embedded sign-in", { exact: true })).toBeChecked();
  await menu();
  await sidebar.getByRole("link", { name: "Choose an SDK", exact: true }).click();
  await expect(page.locator(".sdk-install select")).toHaveValue("vue");
  await expect(page.getByLabel("Initial framework")).toHaveValue("fastapi");
  await expect(page.locator("main")).toContainText("--framework fastapi --frontend vue --mode embedded");
});

test("unsupported examples point to an available guide and keep the selected pair", async ({ page }) => {
  await page.goto("quickstarts/?version=0.1.4&mode=embedded&pair=vue-fastapi#configure");
  await expect(page.locator("#configure")).toBeInViewport();
  await expect(page.locator("#selected-guide")).toContainText('mode="popup"');
  await expect(page).not.toHaveURL(/mode=embedded/);
  await expect(page.locator(".version-notice")).toContainText("SDK 0.1.4");
  await page.getByRole("button", { name: "查看 SDK 0.2.0 文档" }).click();
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + FastAPI");
  await expect(page.locator("#selected-guide")).toContainText('mode="embedded"');
  await expect(jsCommand(page)).toContainText("@seeridia/authority-vue@0.2.0");
  await page.goto("en/reference/?version=0.1.4#frame-handoff");
  await expect(page.locator("#embedded-required")).toBeInViewport();
  await expect(page.locator("#frame-handoff")).toHaveCount(0);
  await expect(page).toHaveURL(/#embedded-required$/);
  await page.getByRole("button", { name: "View SDK 0.2.0 docs" }).click();
  await expect(page.locator("#frame-handoff")).toBeInViewport();
  await page.goto("en/frameworks/?pair=svelte-express");
  await expect(page.locator(".stack-result pre")).toHaveCount(0);
  await expect(page.locator(".stack-result")).toContainText("no tested guide");
  await page.getByRole("button", { name: "Fastify 5" }).click();
  await expect(page.locator(".stack-result pre")).toContainText("authority-svelte");
  await page.goto("en/sdk/?pair=svelte-fastify&version=0.4.1&package=mcp");
  await expect(page.locator(".sdk-install select")).toHaveValue("mcp");
  await expect(page.locator("main")).toContainText("cannot initialize this framework");
  await expect(page.locator("main")).not.toContainText("init --framework express");
  await page.getByLabel("Initial framework").selectOption("express");
  await expect(page.locator("main")).toContainText("init --framework express");
});

test("self-host tasks link the translated mail, bootstrap, application and session checks", async ({ page }) => {
  await page.goto("self-host/");
  await page.locator(".task-links").getByRole("link", { name: "配置邮件" }).click();
  await expect(page.locator("#邮件与首管")).toBeInViewport();
  if (page.viewportSize().width < 890) await page.locator(".mobile-tools .menu-open").click();
  await page.getByRole("link", { name: "English" }).click();
  await expect(page).toHaveURL(/en\/self-host\/\?version=0\.5\.0#mail-and-first-administrator$/);
  await expect(page.locator("#mail-and-first-administrator")).toBeInViewport();
  await page.locator(".task-links").getByRole("link", { name: "Find the first administrator ID" }).click();
  await expect(page.locator("#first-admin-id")).toBeInViewport();
  for (const dir of ["en/", ""]) {
    await page.goto(dir + "manage/#first-admin-id");
    const commands = page.locator("main pre");
    await expect(commands.nth(0)).toContainText("read -r -s");
    await expect(commands.nth(0)).toContainText("job bootstrap:lookup");
    await expect(commands.nth(1)).toContainText("SEER_BOOTSTRAP_USER_ID:?");
    await expect(commands.nth(1)).toContainText("bootstrap_admin issue");
    await expect(commands.nth(2)).toContainText("getpass.getpass");
    await expect(commands.nth(2)).toContainText("bootstrap_admin complete");
    await expect(page.locator("#check-setup + p + ol > li")).toHaveCount(4);
    await page.locator('main a[href$="/troubleshooting/#session-check"]').click();
    await expect(page.locator("#session-check")).toBeInViewport();
    await expect(page.locator("#session-check + p")).toContainText("authenticated");
    await page.keyboard.press("/");
    await page.locator("dialog input").fill("bootstrap:lookup");
    await expect(page.locator("#result-0")).toHaveAttribute("href", basePath + "/" + dir + "manage/#first-admin-id");
    await page.keyboard.press("Enter");
    await expect(page.locator("#first-admin-id")).toBeInViewport();
  }
});

test("clipboard denial selects only the requested code and exposes a manual page link", async ({ page }) => {
  await page.addInitScript(() => {
    Object.defineProperty(navigator, "clipboard", {
      value: { writeText: async () => { throw new DOMException("Blocked", "NotAllowedError"); } },
    });
  });
  await page.goto("en/quickstarts/?pair=vue-fastapi&version=0.4.1#configure");
  const env = page.locator("#environment");
  await env.getByRole("button", { name: "Copy code" }).click();
  await expect(env.getByRole("button", { name: "Copy manually" })).toBeVisible();
  expect(await page.evaluate(() => getSelection().toString())).toBe(await env.locator("pre").textContent());
  await page.locator("#route-link").click();
  const link = page.locator(".manual-copy");
  await expect(link).toBeFocused();
  expect(new URL(await link.inputValue()).searchParams.get("pair")).toBe("vue-fastapi");
  expect(await link.evaluate(el => el.selectionEnd - el.selectionStart)).toBe((await link.inputValue()).length);
});

test("mobile navigation restores focus and scroll on backdrop, close and Escape", async ({ page }) => {
  await page.setViewportSize({ width: 402, height: 860 });
  await page.goto("quickstarts/?pair=vue-fastapi#server");
  await expect(page.locator("#selected-guide h3")).toHaveText("Vue + FastAPI");
  await expect(page.locator("#server")).toBeInViewport();
  await page.waitForFunction(() => {
    const top = document.getElementById("server").getBoundingClientRect().top;
    return Math.abs(top - parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop)) < 1;
  });
  const opener = page.getByRole("button", { name: "打开导航" });
  const drawer = page.getByRole("dialog", { name: "站点导航" });
  const close = drawer.getByRole("button", { name: "关闭", exact: true });
  const position = await page.evaluate(() => scrollY);
  for (const method of ["backdrop", "button", "escape"]) {
    // Locator.click scrolls this sticky button to the center before pointerdown.
    // Hit its visible position so the entire open/close cycle is measured.
    await expect(opener).toBeInViewport({ ratio: 1 });
    const { x, y, width, height } = await opener.boundingBox();
    await page.mouse.click(x + width / 2, y + height / 2);
    await expect(close).toBeFocused();
    await page.keyboard.press("Tab");
    expect(await drawer.evaluate(node => node.contains(document.activeElement) && node.matches(":modal"))).toBe(true);
    if (method === "backdrop") await page.mouse.click(6, 180);
    else if (method === "button") await close.click();
    else await page.keyboard.press("Escape");
    await expect(drawer).toHaveCount(0);
    await expect(opener).toBeFocused();
    expect(await page.evaluate(() => scrollY)).toBe(position);
  }
});
