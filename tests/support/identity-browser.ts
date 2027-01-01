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
  const controls = new Set<string>();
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
        swatch.style.color = "var(--brand)";
        const brand = getComputedStyle(swatch).color;
        swatch.remove();
        return {
          visual: root.dataset.visual,
          dark: root.classList.contains("dark"),
          url: new URL(src).pathname,
          color,
          primary,
          brand,
          width: img.naturalWidth,
          height: img.naturalHeight,
        };
      });
      assert.equal(data.visual, visual);
      assert.equal(data.dark, mode === "dark");
      assert.equal(data.url, `/visuals/${visual}.svg`);
      assert.deepEqual([data.width, data.height], [734, 1056]);
      assert.equal(data.brand, data.color);
      assert.notEqual(data.brand, data.primary);
      colors.add(data.color);
      controls.add(data.primary);
      await page.waitForFunction((primary) => {
        const button = document.querySelector('button[type="submit"]');
        return !!button && getComputedStyle(button).backgroundColor === primary;
      }, data.primary);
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
    assert.deepEqual(banner, [`/visuals/${visual}-wide.svg`, 1440, 810, "166px"]);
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
  assert.equal(controls.size, 2);
  console.log("PASS eight themed logos, neutral actions, light and dark");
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
  let subject: "8517" | "8518" | "8519" | "cancel" | "unavailable" = "8517";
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
    phase("legacy links cannot create or link accounts");
    await page.setViewportSize({ width: 320, height: 720 });
    for (const result of ["unlinked", "check"]) {
      await page.goto(`${signIn}/github?result=${result}&ticket=${"a".repeat(24)}`);
      await page.getByText(/请重新发起登录/).waitFor();
      assert.equal(await page.locator("form").count(), 0);
      assert.equal(await button(page, "确认关联").count(), 0);
    }
    phase("new GitHub subject, automatic registration without a password");
    await page.goto(signIn);
    await page.getByText(/自动注册 SEER 账户/).waitFor();
    await githubButton(page).click();
    await path(page, "/account/overview");
    await button(page, "暂不添加").waitFor();
    await page.getByRole("link", { name: "设置登录密码" }).waitFor();
    await checkPage(page, "github-overview");
    await button(page, "暂不添加").click();
    await page.reload();
    await page.getByRole("heading", { name: "添加备用登录方式" }).waitFor();
    assert.equal(await button(page, "暂不添加").count(), 0);
    assert.equal(await page.locator("html").getAttribute("data-visual"), "h");

    phase("customize the generated username and protect the only sign-in method");
    await page.goto(`${lab.origin}/account/profile`);
    const field = page.locator("#handle");
    assert.ok(await field.inputValue());
    await field.fill("orbitreader");
    await button(page, "保存").click();
    await page.getByText("个人资料已更新。").waitFor();
    await page.goto(`${lab.origin}/account/security`);
    const bound = page.getByRole("button", { name: /^GitHub.*已关联/ });
    await bound.click();
    await page.getByRole("heading", { name: "暂时不能解除关联" }).waitFor();
    await button(page, "验证邮箱").waitFor();
    await checkPage(page, "github-only");
    await button(page, "设置密码").click();
    phase("set first password after recent GitHub verification");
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
    await page.locator(".ac-hero").getByText("@orbitreader", { exact: true }).waitFor();
    await checkPage(page, "github-repeat");
    console.log("PASS automatic registration, backup required, set password and sign in both ways");
    await context.clearCookies();

    async function verifyAccount(identifier: string, password: string) {
      await page.getByRole("heading", { name: "验证已有账户" }).waitFor();
      assert.equal(await githubButton(page).count(), 0);
      assert.equal(await button(page, "创建账户").count(), 0);
      await button(page, "使用用户名和密码").click();
      await page.locator("#email").fill(identifier);
      await page.locator("#password").fill(password);
      await button(page, "验证已有账户").click();
    }
    async function authorizeGithub(expected: "occupied" | "confirm") {
      const authorize = button(page, "前往 GitHub 授权");
      await authorize.waitFor();
      const previous = page.url();
      phase(`GitHub ${expected}: authorization and callback`);
      await authorize.click();
      // The callback rotates the ticket while keeping the same pathname. Separate
      // that round trip from loading the new proof, and never retry authorization.
      await page.waitForURL((url) => url.origin === lab.origin && url.href !== previous, {
        waitUntil: "commit",
        timeout: 20_000,
      });
      const { pathname, searchParams } = new URL(page.url());
      assert.equal(pathname, "/sign-in/link");
      assert.equal(searchParams.get("result"), expected === "occupied" ? "occupied" : null);
      if (expected === "occupied") {
        await page.getByRole("heading", { name: "平台账号已被关联" }).waitFor();
        assert.equal(await button(page, "确认关联").count(), 0);
        return;
      }
      phase("GitHub callback: inspect rotated ticket and show confirmation");
      assert.ok(searchParams.has("ticket"));
      const heading = page.getByRole("heading", {
        name: /^(确认关联|授权请求已失效|平台账号已被关联)$/,
      });
      assert.equal(await heading.innerText({ timeout: 20_000 }), "确认关联");
      await button(page, "确认关联").waitFor();
    }
    async function linkGithub(expected: "occupied" | "confirm") {
      await page.goto(signIn);
      await button(page, "关联已有账号").click();
      await button(page, "关联 GitHub").click();
      await verifyAccount(owner.email, owner.password);
      await authorizeGithub(expected);
    }
    phase("an occupied external identity cannot be attached to a second account");
    await linkGithub("occupied");
    phase("verify an existing account before authorizing a new platform account");
    subject = "8518";
    await linkGithub("confirm");
    await page.getByText(owner.name, { exact: true }).waitFor();
    await page.getByText("orbit-8518", { exact: true }).waitFor();
    await checkPage(page, "github-link");
    await button(page, "确认关联").click();
    await path(page, "/account/overview");
    await context.clearCookies();
    await page.goto(signIn);
    await githubButton(page).click();
    await path(page, "/account/overview");
    assert.ok((await page.locator("body").innerText()).includes(owner.name));
    phase("deny a duplicate username after linking");
    await page.goto(`${lab.origin}/account/profile`);
    await field.fill("orbitreader");
    await button(page, "保存").click();
    await page.getByText(/用户名已被使用/).waitFor();
    await checkPage(page, "github-taken");
    await field.fill("atlasreader");
    await button(page, "保存").click();
    await page.getByText("个人资料已更新。").waitFor();
    console.log("PASS occupied identity denied, explicit link, reuse GitHub and username retry");

    phase("unlink via an independent method, then link from the personal portal");
    await page.setViewportSize({ width: 1468, height: 1056 });
    await page.goto(`${lab.origin}/account/security`);
    await bound.click();
    await button(page, "继续验证").click();
    await verifyAccount(owner.email, owner.password);
    await button(page, "确认解除关联").waitFor();
    assert.equal(await button(page, "前往 GitHub 授权").count(), 0);
    await button(page, "确认解除关联").click();
    await page.waitForURL(`${lab.origin}/account/security?unlinked=1`);
    await page.getByText(/已解除关联.*重新关联/).waitFor();
    await page.getByRole("button", { name: /^GitHub.*关联后/ }).click();
    await button(page, "继续验证").click();
    await verifyAccount(owner.email, owner.password);
    await authorizeGithub("confirm");
    await button(page, "确认关联").click();
    await page.waitForURL(`${lab.origin}/account/security?linked=1`);
    await page.getByText(/已关联平台账号/).waitFor();
    await bound.waitFor();
    await checkPage(page, "github-relinked");
    console.log("PASS independent verification for unlink, portal relink and result notices");
    phase("recover an interrupted external sign-in without losing the client");
    subject = "unavailable";
    await context.clearCookies();
    const rp = await relyingParty(lab.issuer, client, lab.transport);
    const { url, checks } = await rp.begin();
    await page.goto(url.href);
    await githubButton(page).waitFor();
    const pending = new URL(page.url()).searchParams.get("flow");
    assert.ok(pending);
    await githubButton(page).click();
    const retry = button(page, "重试 GitHub 登录");
    await retry.waitFor();
    assert.ok(pending === new URL(page.url()).searchParams.get("flow"));
    await checkPage(page, "external-retry");
    const retryAttempt = page.waitForRequest(
      (request) => new URL(request.url()).pathname === "/api/v1/identity/github/start",
    );
    await Promise.all([page.waitForEvent("domcontentloaded"), retryAttempt, retry.click()]);
    await retry.waitFor();
    await page.getByRole("link", { name: "使用其他登录方式" }).click();
    await githubButton(page).waitFor();
    assert.ok(pending === new URL(page.url()).searchParams.get("flow"));
    await githubButton(page).click();
    await retry.waitFor();
    subject = "cancel";
    const cancelled = page.waitForRequest((request) =>
      request.url().startsWith(`${client.callback}?`),
    );
    const [callback] = await Promise.all([
      cancelled,
      page.waitForURL((url) => url.origin === lab.reader),
      button(page, "取消并返回应用").click(),
    ]);
    const refusal = new URL(callback.url()).searchParams;
    assert.ok(refusal.get("state") === checks.expectedState);
    assert.equal(refusal.get("error"), "access_denied");
    assert.ok(!refusal.has("code"));
    console.log(
      "PASS external failure recovery, other methods, original client and confirmed cancellation",
    );
    phase("direct provider cancellation returns to original RP");
    await context.clearCookies();
    const direct = await rp.begin();
    direct.url.searchParams.set("seer_method", "github");
    const returned = page.waitForRequest((req) => req.url().startsWith(`${client.callback}?`));
    const [response] = await Promise.all([returned, page.goto(direct.url.href)]);
    const params = new URL(response.url()).searchParams;
    assert.equal(params.get("state"), direct.checks.expectedState);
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
