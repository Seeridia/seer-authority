import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { basePath } from "../scripts/base-path.mjs";
import { defaultPackageSource } from "../lib/examples.ts";

const releaseURL = "https://github.com/Seeridia/seer-sdk/releases/download/v0.1.0";
const pythonPackage = "seer-authority[fastapi]==0.1.0";
const jsCommand = (page) => page.locator("figure").filter({ hasText: "JavaScript · npm" }).locator("pre");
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
  expect(pages("zh")).toHaveLength(10);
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
      for (const id of ["", ...ids]) seen.add(url.pathname + (id ? "#" + id : ""));
      for (const entry of index.filter((e) => e.lang === lang && e.slug === slug && e.id)) {
        expect(ids, path + " -> " + entry.id).toContain(entry.id);
      }
      links.push(...await page.locator("a[href]").evaluateAll((nodes) => nodes.map((node) => node.href)));
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(page.viewportSize().width);
    }
  }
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
  await page.keyboard.press("Control+k");
  const input = page.getByRole("combobox");
  await expect(input).toBeFocused();
  await input.fill("attempt_expired");
  await expect(page.locator("#results")).toContainText("故障排查");
  await input.press("ArrowDown");
  await expect(input).toHaveAttribute("aria-activedescendant", "result-1");
  await input.fill("@seeridia/authority-react");
  await expect(page.locator("#results")).toContainText("SDK");
  await input.fill("SEER_SQLITE_PATH");
  await expect(page.locator("#result-0")).toContainText("FastAPI");
  await input.fill("Vue PyPI " + pythonPackage);
  await expect(page.locator("#result-0")).toContainText("Vue + FastAPI");
  await input.fill("@seeridia/authority-next@0.1.0");
  await expect(page.locator("#result-0")).toContainText("React + Next.js");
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
  await expect(jsCommand(page)).toContainText("@seeridia/authority-admission@0.1.0");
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
  for (const item of index.filter((row) => row.lang === "en" && row.query)) {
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
    await expect(main).toContainText(lang ? "All nine JS packages are published on npm" : "9 个 JS 包均已在 npm 发布");
    await expect(main).toContainText(lang ? "passed a clean install" : "已通过全新环境安装");
    await expect(main).toContainText("shasum -a 256 -c SHA256SUMS");
    await expect(main.locator('a[href="https://github.com/Seeridia/seer-sdk/releases/tag/v0.1.0"]')).toHaveCount(1);
    await expect(main.locator('a[href="https://pypi.org/project/seer-authority/0.1.0/"]')).toHaveCount(1);
    await expect(main.locator('a[href="https://github.com/Seeridia/seer-authority-oss/releases/tag/v0.1.0"]')).toHaveCount(1);
    await page.goto(lang + "self-host/");
    await expect(main).toContainText("git clone --branch v0.1.0");
    await expect(main).toContainText("docker load --input dist/authority/seer-authority-linux-amd64.tar.gz");
    await expect(main).toContainText("cat dist/authority/offline.env >> deploy/.env");
    await expect(main).toContainText("up -d --no-build --wait");
    await page.goto(lang + "sdk/");
    await expect(main).toContainText("npm install --save-exact @seeridia/authority@0.1.0");
    await expect(main).toContainText("@next");
    await expect(main).toContainText("npm install -D --save-exact @seeridia/create-authority@0.1.0");
    await expect(main).toContainText(`python -m pip install '${pythonPackage}' uvicorn`);
    await expect(main.locator(`a[href="${releaseURL}/seeridia-create-authority-0.1.0.tgz"]`)).toHaveCount(1);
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
    const expected = source === "npm" ? "@seeridia/authority-next@0.1.0"
      : (source === "release" ? releaseURL : "../seer-sdk/dist") + "/seeridia-authority-next-0.1.0.tgz";
    await expect(jsCommand(page)).toContainText(expected);
    expect(await jsCommand(page).evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
    await jsCommand(page).locator("..").getByRole("button").click();
    await expect.poll(() => page.evaluate(() => navigator.clipboard.readText())).toBe(await jsCommand(page).textContent());
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(page.viewportSize().width);
  }
  await expect(page.locator("#selected-guide")).toContainText("9 个 JS 包均已在 npm 发布");
  await page.goto("en/quickstarts/?packages=release&pair=vue-nuxt#selected-guide");
  await expect(page.getByRole("radio", { name: "GitHub Release" })).toBeChecked();
  await expect(jsCommand(page)).toContainText(releaseURL + "/seeridia-authority-nuxt-0.1.0.tgz");
  await page.getByRole("button", { name: "Reset" }).click();
  await expect(sourceOption(page, defaultPackageSource)).toBeChecked();
  await expect(page).toHaveURL(new RegExp(basePath + "/en/quickstarts/$"));
});

test("all nine preview guides install matched npm, Release and local packages, with Python from PyPI", async ({ page }) => {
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
    await expect(page.locator("#selected-guide")).toContainText("All nine JS packages are published on npm");
    const deps = ["authority", ...suffixes.map((name) => "authority-" + name)];
    const command = jsCommand(page);
    const npmArgs = () => command.evaluate((el) => el.textContent.match(/@seeridia\/\S+/g));
    await expect(command).toContainText("npm install --save-exact");
    expect(await npmArgs(), pair).toEqual(deps.map((name) => `@seeridia/${name}@0.1.0`));
    await expect(command).not.toContainText(".tgz");
    if (python) {
      await expect(page.getByLabel("Enhanced admission")).toHaveCount(0);
      await expect(command).not.toContainText("pg@");
    } else {
      await page.getByLabel("Enhanced admission").check();
      deps.splice(deps.indexOf("authority-server") + 1, 0, "authority-admission");
      expect(await npmArgs(), pair).toEqual(deps.map((name) => `@seeridia/${name}@0.1.0`));
    }
    for (const [source, path] of [["release", releaseURL], ["local", "../seer-sdk/dist"]]) {
      await sourceOption(page, source).check();
      const archives = await command.evaluate((el) => el.textContent.match(/\S+\.tgz/g));
      expect(archives, pair).toEqual(deps.map((name) => `${path}/seeridia-${name}-0.1.0.tgz`));
      await expect(command).not.toContainText("@seeridia/");
      if (python) {
        const pip = page.locator("figure").filter({ hasText: "Python · PyPI" }).locator("pre");
        await expect(pip).toHaveText(`python -m pip install '${pythonPackage}' uvicorn`);
        expect(await pip.evaluate((el) => el.scrollWidth <= el.clientWidth)).toBeTruthy();
      }
    }
  }
});

test("mobile menu, component demos and persistent theme", async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto("en/");
  await page.getByRole("button", { name: "Toggle color scheme" }).click();
  await page.getByRole("button", { name: "Open navigation" }).click();
  await page.getByRole("dialog").getByRole("link", { name: "Sign-in components" }).click();
  await expect(page).toHaveURL(new RegExp(basePath + "/en/components/$"));
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  for (const [label, snippet] of [["React", "authority-react"], ["Vue", "authority-vue"], ["Svelte", "authority-svelte"], ["JavaScript", "mountSignIn"]]) {
    await page.getByRole("button", { name: label, exact: true }).click();
    await expect(page.locator("pre").first()).toContainText(snippet);
  }
  await page.getByRole("combobox").selectOption("review");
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
