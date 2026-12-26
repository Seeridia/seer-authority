import { expect, test } from "@playwright/test";
import { AxeBuilder } from "@axe-core/playwright";
import { basePath } from "../scripts/base-path.mjs";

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
      await page.setViewportSize({ width: 360, height: 800 });
      expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(360);
    }
  }
  for (const href of new Set(links)) {
    const url = new URL(href);
    if (url.origin === new URL(baseURL).origin) {
      expect(seen.has(url.pathname + decodeURIComponent(url.hash)), href).toBeTruthy();
    } else expect(url.protocol).toBe("https:");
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
  await page.getByRole("combobox", { name: "状态", exact: true }).selectOption("anonymous");
  await page.getByLabel("已有用户表").check();
  await page.getByLabel("增强准入").check();
  await page.getByLabel("Release 候选地址").check();
  await expect(page.locator(".pairs button")).toHaveCount(1);
  await expect(page.locator("main section")).toContainText("seeridia-authority-admission-0.1.0.tgz");
  await page.getByRole("button", { name: "复制路径链接" }).click();
  await expect(page.locator("#route-link")).toContainText("已复制");
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link.startsWith(baseURL + "quickstarts/?")).toBeTruthy();
  expect(link).not.toContain("unrelated");
  expect(link).toContain("pair=react-express");
  expect(new URL(link).hash).toBe("#selected-guide");
  const shared = await context.newPage();
  await shared.setViewportSize({ width: 375, height: 812 });
  await shared.goto(link);
  await expect(shared.locator(".pairs button")).toHaveCount(1);
  await expect(shared.getByLabel("增强准入")).toBeChecked();
  await expect(shared.locator("#selected-guide h3")).toBeInViewport({ ratio: 1 });
  await shared.getByRole("link", { name: "English" }).click();
  await expect(shared.getByLabel("Existing users")).toBeChecked();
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
});

test("verification levels, Python mapping, framework switch and protocol-only guidance", async ({ page }) => {
  await page.goto("quickstarts/?frontend=vue&backend=fastapi&identity=existing&access=enhanced");
  const selected = page.locator("#selected-guide");
  await expect(selected.getByRole("heading", { level: 3 })).toHaveText("Vue + FastAPI");
  await expect(selected).toContainText("authorize=authorize");
  await expect(selected).toContainText("SITE_DB_PATH");
  await expect(selected).not.toContainText("SERVICE_KEY");
  await expect(page.locator("#route-link")).not.toHaveAttribute("data-query", /enhanced/);
  await selected.locator("summary").click();
  await expect(selected.locator("details")).toContainText("模拟身份中心");
  const filter = (name) => page.getByRole("combobox", { name, exact: true });
  await filter("前端").selectOption("react");
  await expect(selected).toContainText("React + FastAPI");
  await expect(selected).toContainText("SELECT 1 FROM site_identity");
  await expect(selected).toContainText("authority-react");
  await page.getByRole("button", { name: "重置" }).click();
  await filter("状态").selectOption("simulated");
  await expect(page.locator(".pairs button")).toHaveCount(1);
  await expect(selected).toContainText("Vue + FastAPI");
  await filter("状态").selectOption("protocol");
  await expect(selected.locator("pre")).toHaveCount(0);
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
      await expect(section).toContainText("seeridia-authority-0.1.0.tgz");
      await expect(section).toContainText("/api/me");
      await expect(section).toContainText("popup");
      await expect(section).toContainText("Login against a real issuer is unverified");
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
