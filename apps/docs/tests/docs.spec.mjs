import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { basePath } from "../scripts/base-path.mjs";
import { readFileSync, readdirSync } from "node:fs";
import { defaultPackageSource } from "../lib/examples.ts";

const releaseURL = "https://github.com/Seeridia/seer-sdk/releases/download/v0.2.0";
const pythonPackage = "seer-authority[fastapi]==0.2.0";
const contracts = JSON.parse(readFileSync(new URL("../lib/sdk-contract.json", import.meta.url), "utf8"));
const jsCommand = (page) => page.locator("figure").filter({ hasText: "JavaScript · " }).locator("pre");
const sourceOption = (page, source) => page.locator(`input[name="source"][value="${source}"]`);

test.beforeEach(async ({ page }) => {
  page.on("pageerror", (error) => { throw error; });
  page.on("response", (response) => {
    if (response.status() >= 400) throw Error(response.url() + ": " + response.status());
  });
});

test("static routes, assets, hashes and search index resolve under the build prefix", async ({ page, request, baseURL }) => {
  const response = await request.get("search.json");
  expect(response.ok()).toBeTruthy();
  const index = await response.json();
  const pages = (lang) => [...new Set(index.filter((e) => e.lang === lang).map((e) => e.slug))];
  expect(pages("zh")).toEqual(pages("en"));
  expect(pages("zh")).toHaveLength(12);
  expect(Object.keys(contracts)).toEqual(["0.2.0", "0.1.4", "0.1.0"]);
  for (const lang of ["zh", "en"]) {
    const versionsFor = id => index.filter(e => e.lang === lang && e.id === id).map(e => e.version);
    expect(versionsFor("brand")).toEqual(["0.2.0", "0.1.4"]);
    for (const id of ["embedded", "availability", "frame-handoff", "embedded-host", "visuals"]) {
      expect(versionsFor(id), id).toEqual(["0.2.0"]);
    }
    for (const entry of index.filter(e => e.lang === lang && e.version)) {
      expect(new URLSearchParams(entry.query).get("version")).toBe(entry.version);
      if (entry.version !== "0.2.0") expect(entry.body).not.toMatch(/embedded|SEER_FRAME_ORIGIN|--frontend/);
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

test("bilingual offline index handles keyboard, error codes, package names and framework pairs", async ({ page }) => {
  await page.goto("./");
  await expect(page.getByRole("button", { name: "搜索文档" })).toHaveAttribute("aria-keyshortcuts", "Control+k Meta+k");
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox");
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
  await page.getByLabel("已有用户表").check();
  await page.getByLabel("增强准入").check();
  await page.getByLabel("npm 精确版本").check();
  await expect(page.locator(".pairs button")).toHaveCount(1);
  await expect(jsCommand(page)).toContainText("@seeridia/authority-admission@0.2.0");
  await page.getByRole("button", { name: "复制路径链接" }).click();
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
  await expect(shared.getByLabel("Existing users")).toBeChecked();
  await expect(shared.getByLabel("npm exact version")).toBeChecked();
  await expect(shared.locator(".pairs button")).toHaveCount(1);
  await expect(shared.locator("main")).toContainText("createAdmission");
  await expect(shared.locator("main")).toContainText("SELECT 1 FROM site_identity");
  const figure = shared.locator("figure").filter({ hasText: "app.use(" }).first();
  await figure.getByRole("button").click();
  await expect.poll(() => shared.evaluate(() => navigator.clipboard.readText())).toBe(await figure.locator("pre").textContent());
  await shared.getByRole("combobox", { name: "Status", exact: true }).selectOption("protocol");
  await expect(shared.locator("main")).toContainText("No listed combinations");
  await shared.getByRole("button", { name: "Reset" }).click();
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
  await page.getByRole("button", { name: "重置" }).click();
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
    await expect(main).toContainText(lang ? "13 assets" : "13 个附件");
    await expect(main.locator("#embedded-release")).toContainText(lang ? "Embedded sign-in" : "同页登录");
    await expect(main).toContainText(lang ? "passed a clean install" : "已通过全新环境安装");
    await expect(main).toContainText("shasum -a 256 -c SHA256SUMS");
    await expect(main.locator('a[href="https://github.com/Seeridia/seer-sdk/releases/tag/v0.2.0"]')).toHaveCount(1);
    await expect(main.locator('a[href="https://pypi.org/project/seer-authority/0.2.0/"]')).toHaveCount(1);
    await main.getByRole("button", { name: "SEER Authority" }).click();
    await expect(main.locator('a[href="https://github.com/Seeridia/seer-authority-oss/releases/tag/v0.1.0"]')).toHaveCount(1);
    await page.goto(lang + "self-host/");
    await expect(main).toContainText("git clone --branch v0.1.0");
    await expect(main.locator("#embedded-host + .callout")).toContainText(/SDK 0\.2\.0.*main.*v0\.1\.0|main.*SDK 0\.2\.0.*v0\.1\.0/);
    await expect(main).toContainText("releases/download/v0.1.0");
    await expect(main).toContainText("docker load --input dist/authority/seer-authority-linux-amd64.tar.gz");
    await expect(main).toContainText("cat dist/authority/offline.env >> deploy/.env");
    await expect(main).toContainText("up -d --no-build --wait");
    await page.goto(lang + "sdk/");
    await expect(main).toContainText("npm install --save-exact @seeridia/authority@0.2.0");
    await expect(main).toContainText("@next");
    await expect(main).toContainText("npm install -D --save-exact @seeridia/create-authority@0.2.0");
    await main.locator("select").selectOption("fastapi");
    await expect(main).toContainText("npx create-authority init --framework fastapi");
    await expect(main).toContainText(`python -m pip install '${pythonPackage}' uvicorn`);
    await expect(main.locator(`a[href="${releaseURL}/seeridia-create-authority-0.2.0.tgz"]`)).toHaveCount(1);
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

test("the configured source handles reset and invalid input while explicit links keep their selection", async ({ page }) => {
  await page.goto("quickstarts/?pair=react-next&packages=unknown");
  await expect(page.locator("#selected-guide h3")).toHaveText("React + Next.js");
  await expect(sourceOption(page, defaultPackageSource)).toBeChecked();
  await expect(page.locator(".sources label").first()).toContainText("首选");
  await expect(page.locator("#route-link")).toHaveAttribute("data-query", new RegExp("packages=" + defaultPackageSource));
  await expect(page.locator("#route-link")).not.toHaveAttribute("data-query", /unknown/);
  for (const source of ["release", "local", "npm"]) {
    await sourceOption(page, source).check();
    await expect(page.locator("#route-link")).toHaveAttribute("data-query", new RegExp("packages=" + source));
    await page.reload();
    await expect(page.locator("#selected-guide h3")).toHaveText("React + Next.js");
    await expect(sourceOption(page, source)).toBeChecked();
    const expected = source === "npm" ? "@seeridia/authority-next@0.2.0"
      : (source === "release" ? releaseURL : "../seer-sdk/dist") + "/seeridia-authority-next-0.2.0.tgz";
    await expect(jsCommand(page)).toContainText(expected);
    expect(await jsCommand(page).evaluate((el) => el.scrollWidth <= el.clientWidth || getComputedStyle(el).overflowX === "auto")).toBeTruthy();
    await jsCommand(page).locator("..").getByRole("button").click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await jsCommand(page).textContent());
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  }
  await expect(page.locator("#selected-guide")).toContainText("npm 命令将所选 SDK 包固定到 0.2.0");
  await page.goto("en/quickstarts/?packages=release&pair=vue-nuxt#selected-guide");
  await expect(page.getByRole("radio", { name: "GitHub Release" })).toBeChecked();
  await expect(jsCommand(page)).toContainText(releaseURL + "/seeridia-authority-nuxt-0.2.0.tgz");
  await page.getByRole("button", { name: "Reset" }).click();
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
    await expect(page.locator("#selected-guide")).toContainText("The npm command pins the SDK packages for your stack to 0.2.0");
    const deps = ["authority", ...suffixes.map((name) => "authority-" + name)];
    const command = jsCommand(page);
    const npmArgs = () => command.evaluate((el) => el.textContent.match(/@seeridia\/\S+/g));
    await expect(command).toContainText("npm install --save-exact");
    expect(await npmArgs(), pair).toEqual(deps.map((name) => `@seeridia/${name}@0.2.0`));
    await expect(command).not.toContainText(".tgz");
    if (python) {
      await expect(page.getByLabel("Enhanced admission")).toHaveCount(0);
      await expect(command).not.toContainText("pg@");
    } else {
      await page.getByLabel("Enhanced admission").check();
      deps.splice(deps.indexOf("authority-server") + 1, 0, "authority-admission");
      expect(await npmArgs(), pair).toEqual(deps.map((name) => `@seeridia/${name}@0.2.0`));
    }
    for (const [source, path] of [["release", releaseURL], ["local", "../seer-sdk/dist"]]) {
      await sourceOption(page, source).check();
      const archives = await command.evaluate((el) => el.textContent.match(/\S+\.tgz/g));
      expect(archives, pair).toEqual(deps.map((name) => `${path}/seeridia-${name}-0.2.0.tgz`));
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
  for (const path of ["./", "quickstarts/", "components/", "en/sdk/", "self-host/"]) {
    await page.goto(path);
    for (const theme of ["light", "dark"]) {
      await page.evaluate((value) => document.documentElement.dataset.theme = value, theme);
      const { violations } = await new AxeBuilder({ page }).withTags(["wcag2a", "wcag2aa", "wcag21aa"]).analyze();
      expect(violations.map((v) => [v.id, v.nodes[0].target, v.nodes[0].failureSummary]), path + theme).toEqual([]);
    }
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
  await expect(versions).toHaveValue("0.2.0");
  await expect(versions.locator("option")).toHaveText(["0.2.0", "0.1.4", "0.1.0"]);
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

test("tagged declarations, frame configuration and CLI options follow the selected release", async ({ page }) => {
  const main = page.locator("main");
  for (const version of ["0.1.4", "0.1.0", "0.2.0"]) {
    const api = contracts[version];
    const embedded = version === "0.2.0";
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
    await expect(main).toContainText("@seeridia/create-authority@" + version);
    await expect(main).toContainText("seer-authority[fastapi]==" + version);
    await expect(main.locator("select option")).toHaveText(api.frameworks);
    if (embedded) await expect(main).toContainText(api.modes.join(" / "));
    await main.locator("select").selectOption("nuxt");
    await expect(main).toContainText("init --framework nuxt");
    if (embedded) {
      await expect(main).toContainText("--framework nuxt --frontend vue --mode embedded");
      await expect(main).toContainText("doctor --offline --embedded");
    } else await expect(main).not.toContainText(/--frontend|--mode|--embedded|SEER_FRAME_ORIGIN/);

    for (const lang of ["", "en/"]) {
      await page.goto(lang + "identity/" + query + "#availability");
      await expect(main.locator("#availability")).toBeVisible();
      await expect(main).toContainText("SDK 0.2.0");
      await expect(main).toContainText("main");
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
  await expect(page.getByRole("button", { name: "搜索文档" })).toHaveAttribute("aria-keyshortcuts", "Control+k Meta+k");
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
  await expect(page.locator("#install")).toContainText("@seeridia/authority-vue@0.2.0");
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
