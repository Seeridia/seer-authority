import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import type { Client, Person } from "./fixtures";
import type { Lab } from "./https";
import { relyingParty } from "./protocol";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const path = (page: Page, destination: string) =>
  page.waitForURL((url) => url.pathname === destination);
const githubButton = (page: Page) => button(page, "使用 GitHub 继续");

async function checkPage(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  assert.ok(!(await page.content()).includes("github.seer.invalid"));
  if (process.env.P0_SCREENSHOTS === "1")
    await page.screenshot({ path: `.p0/${name}.png`, animations: "disabled", fullPage: true });
}

async function themes(page: Page, origin: string) {
  await page.goto(`${origin}/sign-in`);
  assert.match((await page.locator("html").getAttribute("data-visual")) ?? "", /^[a-h]$/);
  const colors = new Set<string>();
  for (const visual of "abcdefgh") {
    await page.evaluate((value) => sessionStorage.setItem("seer.visual", value), visual);
    await page.reload();
    await page.locator("#address:enabled").waitFor();
    const preferences = page.locator(".auth-preferences summary");
    for (const mode of ["light", "dark"]) {
      const data = await page.evaluate(async () => {
        const root = document.documentElement;
        const element = document.querySelector(".auth-landscape");
        const logo = document.querySelector(".seer-brand");
        const action = document.querySelector('button[type="submit"]');
        if (!element || !logo || !action) throw new Error("Missing branded login");
        const src = getComputedStyle(element).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
        if (!src) throw new Error("Missing artwork");
        const img = new Image();
        img.src = src;
        await img.decode();
        const color = getComputedStyle(logo, "::before").backgroundColor;
        const swatch = document.createElement("div");
        swatch.style.color = "var(--primary)";
        document.body.appendChild(swatch);
        const primary = getComputedStyle(swatch).color;
        swatch.remove();
        return {
          visual: root.dataset.visual,
          dark: root.classList.contains("dark"),
          url: new URL(src).pathname,
          color,
          primary,
          width: img.naturalWidth,
          height: img.naturalHeight,
        };
      });
      assert.equal(data.visual, visual);
      assert.equal(data.dark, mode === "dark");
      assert.equal(data.url, `/visuals/${visual}.svg`);
      assert.deepEqual([data.width, data.height], [734, 1056]);
      assert.equal(data.primary, data.color);
      colors.add(data.color);
      await page.waitForFunction(() => {
        const logo = document.querySelector(".seer-brand");
        const button = document.querySelector('button[type="submit"]');
        return (
          !!logo &&
          !!button &&
          getComputedStyle(logo, "::before").backgroundColor ===
            getComputedStyle(button).backgroundColor
        );
      });
      await checkPage(page, `visual-${visual}-${mode}`);
      await preferences.click();
      await button(page, mode === "light" ? "切换到深色模式" : "切换到浅色模式").click();
      await preferences.click();
    }
    await page.setViewportSize({ width: 390, height: 844 });
    const banner = await page.locator(".auth-middle").evaluate(async (node) => {
      const style = getComputedStyle(node, "::before");
      const src = style.backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
      if (!src || new URL(src).origin !== location.origin) throw new Error("Missing local banner");
      const image = new Image();
      image.src = src;
      await image.decode();
      return [new URL(src).pathname, image.naturalWidth, image.naturalHeight, style.height];
    });
    assert.deepEqual(banner, [`/visuals/${visual}-wide.svg`, 1440, 810, "128px"]);
    await checkPage(page, `visual-${visual}-mobile`);
    await page.setViewportSize({ width: 1920, height: 800 });
    const wide = await page
      .locator(".auth-landscape")
      .evaluate((node) => getComputedStyle(node).backgroundImage);
    assert.ok(wide.includes(`/visuals/${visual}-wide.svg`));
    await checkPage(page, `visual-${visual}-ultrawide`);
    await page.setViewportSize({ width: 1468, height: 1056 });
  }
  assert.equal(colors.size, 16);
  console.log("PASS all eight static visuals, matching logo and action, light and dark");
}

export async function identityBrowser(
  browser: Browser,
  lab: Lab,
  client: Client,
  owner: Person,
  phase: (name: string) => void,
) {
  const page = await browser.newPage({
    colorScheme: "light",
    viewport: { width: 1468, height: 1056 },
  });
  page.setDefaultTimeout(7500);
  let subject: "8517" | "8518" | "8519" | "cancel" = "8517";
  const signIn = `${lab.origin}/sign-in`;
  const context = page.context();
  try {
    await page.route("https://github.com/login/oauth/authorize**", async (route) => {
      const query = new URL(route.request().url()).searchParams;
      const callback = new URL(query.get("redirect_uri") ?? "about:blank");
      const state = query.get("state"),
        challenge = query.get("code_challenge");
      if (
        callback.origin !== lab.origin ||
        callback.pathname !== "/api/v1/identity/github/callback" ||
        query.get("client_id") !== "loopback-fixture" ||
        !state ||
        !challenge ||
        query.get("code_challenge_method") !== "S256"
      )
        return route.abort();
      callback.searchParams.set("state", state);
      callback.searchParams.set("iss", "https://github.com/login/oauth");
      if (subject === "cancel") callback.searchParams.set("error", "access_denied");
      else callback.searchParams.set("code", `${subject}.${challenge}`);
      await route.fulfill({ status: 302, headers: { location: callback.href } });
    });
    phase("visuals and color modes");
    await themes(page, lab.origin);
    phase("new GitHub subject, denied duplicate username");
    await page.setViewportSize({ width: 320, height: 720 });
    await githubButton(page).click();
    const field = page.locator("#username");
    await field.waitFor();
    assert.equal(await page.locator("input").count(), 1);
    await checkPage(page, "github-only");
    await field.fill("orbitreader");
    await button(page, "创建账户").click();
    await page.getByRole("heading", { name: "账户已创建" }).waitFor();
    await button(page, "进入个人中心").click();
    phase("GitHub first login, personal overview");
    await path(page, "/account/overview");
    await button(page, "暂不添加").waitFor();
    await checkPage(page, "github-overview");
    await button(page, "暂不添加").click();
    await page.reload();
    assert.equal(await button(page, "暂不添加").count(), 0);
    assert.equal(await page.locator("html").getAttribute("data-visual"), "h");
    phase("set first password after recent GitHub verification");
    await page.goto(`${lab.origin}/account/security?edit=password`);
    const phrase = randomBytes(24).toString("base64url");
    await page.locator("#new-password").fill(phrase);
    await page.locator("#confirm-password").fill(phrase);
    assert.equal(await page.locator("#proof-pw").count(), 0);
    await button(page, "保存密码").click();
    await path(page, "/sign-in");
    await button(page, "使用用户名和密码").click();
    await page.locator("#email").fill("orbitreader");
    await page.locator("#password").fill(phrase);
    await button(page, "登录").click();
    await path(page, "/account/overview");
    await context.clearCookies();
    await page.goto(signIn);
    await githubButton(page).click();
    await path(page, "/account/overview");
    await checkPage(page, "github-repeat");
    console.log("PASS GitHub without email, username only, add password and sign in both ways");
    await context.clearCookies();
    subject = "8518";
    phase("duplicate username retry and verified link to existing user");
    await page.goto(signIn);
    await githubButton(page).click();
    await field.fill("orbitreader");
    await button(page, "创建账户").click();
    await page.getByText(/该用户名已被使用/).waitFor();
    await checkPage(page, "github-taken");
    await button(page, "关联已有账户").click();
    await page.getByRole("heading", { name: "关联 GitHub" }).waitFor();
    await page.locator("#address").waitFor();
    await button(page, "使用用户名和密码").click();
    await page.locator("#email").fill(owner.email);
    await page.locator("#password").fill(owner.password);
    await button(page, "验证已有账户").click();
    await button(page, "确认关联").waitFor();
    await checkPage(page, "github-link");
    await button(page, "确认关联").click();
    await path(page, "/account/overview");
    await context.clearCookies();
    await page.goto(signIn);
    await githubButton(page).click();
    await path(page, "/account/overview");
    assert.ok((await page.locator("body").innerText()).includes(owner.name));
    console.log("PASS taken username, prove existing account, confirm link and reuse GitHub");
    phase("direct provider cancellation returns to original RP");
    subject = "cancel";
    await context.clearCookies();
    const rp = await relyingParty(lab.issuer, client, lab.transport);
    const { url, checks } = await rp.begin();
    url.searchParams.set("seer_method", "github");
    const returned = page.waitForRequest((req) => req.url().startsWith(`${client.callback}?`));
    await page.goto(url.href);
    const params = new URL((await returned).url()).searchParams;
    assert.equal(params.get("state"), checks.expectedState);
    assert.equal(params.get("error"), "access_denied");
    assert.equal(params.get("iss"), lab.issuer);
    assert.ok(!params.has("code"));
    console.log(
      "PASS explicit GitHub cancellation returns signed-in flow context to the RP without a grant",
    );
  } finally {
    await context.close();
  }
}
