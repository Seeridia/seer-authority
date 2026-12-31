import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import type { Browser, Page } from "@playwright/test";
import { Secret, TOTP } from "otpauth";
import type { Lab } from "./https";
import type { startMailCapture } from "./mail-capture";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
type AccountFixtures = {
  ageSession: (email: string) => Promise<void>;
  keepFinalBackup: (username: string) => Promise<void>;
  setManagerLock: (username: string, locked: boolean) => Promise<void>;
};
const mobile = { width: 390, height: 844 };
const desktop = { width: 1440, height: 992 };
const link = (page: Page, name: string) => page.getByRole("link", { name, exact: true });
async function navigate(page: Page, label: string) {
  if ((page.viewportSize()?.width ?? 0) <= 940) {
    await button(page, "打开导航").click();
    await page.getByRole("dialog").getByRole("link", { name: label, exact: true }).click();
  } else await page.locator(".ac-top").getByRole("link", { name: label, exact: true }).click();
}

async function passwordLogin(page: Page, identifier: string, phrase: string) {
  await button(page, "使用用户名和密码").click();
  await page.locator("#email").fill(identifier);
  await page.locator("#password").fill(phrase);
  await button(page, "登录").click();
}

async function safeScreenshot(page: Page, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await new Promise<void>((done) =>
      requestAnimationFrame(() => requestAnimationFrame(() => done())),
    );
  });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name);
  if (process.env.P0_SCREENSHOTS !== "1") return;
  const safe = await page.evaluate(
    () =>
      !location.hash &&
      !document.querySelector(
        "#continuation, details code, img[src^='data:'], ol code, #codes-saved",
      ) &&
      Array.from(document.querySelectorAll("input")).every(
        (field) => !field.value || field.type === "checkbox" || field.type === "hidden",
      ),
  );
  assert.ok(safe, name);
  await page.screenshot({
    path: `.p0/${name}.png`,
    animations: "disabled",
    fullPage: true,
    mask: [page.locator("input[type=password][value]:not([value=''])")],
    maskColor: "#e3ebe7",
  });
}

async function themes(page: Page, name: string) {
  await safeScreenshot(page, name);
  const account = new URL(page.url()).pathname.startsWith("/account/");
  const original = page.url();
  if (account) {
    await navigate(page, "个人资料");
    await page.getByRole("button", { name: /^外观/ }).click();
    await button(page, "深色").click();
    await page.goto(original);
  } else {
    if ((page.viewportSize()?.width ?? 0) < 801) return;
    await page.locator(".auth-preferences summary").click();
    await button(page, "切换到深色模式").click();
  }
  await page.locator("html.dark").waitFor();
  await safeScreenshot(page, `${name}-dark`);
  if (account) {
    await navigate(page, "个人资料");
    await page.getByRole("button", { name: /^外观/ }).click();
    await button(page, "跟随系统").click();
    await page.goto(original);
  } else {
    await button(page, "切换到浅色模式").click();
    await page.locator(".auth-preferences summary").click();
  }
  await page.locator("html:not(.dark)").waitFor();
}

async function checkArtwork(page: Page) {
  const received = await page.evaluate(async () => {
    const phone = innerWidth <= 800;
    const account = location.pathname.startsWith("/account/");
    const node = document.querySelector(
      account ? ".ac-art" : phone ? ".auth-middle" : ".auth-landscape",
    );
    if (!node) return;
    const style = getComputedStyle(node, phone ? "::before" : null);
    const url = style.backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
    if (!url || new URL(url).origin !== location.origin) return;
    const img = new Image();
    img.src = url;
    await img.decode();
    const visual = document.documentElement.dataset.visual;
    const path = `/visuals/${visual}${account || phone ? "-wide" : ""}.svg`;
    const item = performance.getEntriesByName(url)[0] as PerformanceResourceTiming | undefined;
    return {
      local: new URL(url).pathname === path,
      bytes: item?.encodedBodySize,
      sharp: img.naturalWidth > 0 && img.naturalHeight > 0 && Number.parseFloat(style.height) > 0,
    };
  });
  assert.ok(received?.local && received.sharp && received.bytes && received.bytes < 1024 * 1024);
  return received.bytes;
}

async function openMail(
  page: Page,
  origin: string,
  message: { html: string; url: string },
  title: string,
) {
  assert.ok(new URL(message.url).origin === origin);
  // Render only the local SMTP fixture, with no network access for embedded content.
  await page.goto("about:blank");
  await page.setContent(
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'">${message.html}`,
  );
  const action = link(page, title);
  assert.ok((await action.getAttribute("href")) === message.url);
  await action.click();
  await page.waitForURL(
    (url) => url.origin === origin && url.pathname === new URL(message.url).pathname && !url.hash,
  );
}

async function confirmPassword(page: Page, value: string, submit: string) {
  const again = page.locator("#confirm-password");
  const target = new URL(page.url()).pathname;
  let writes = 0;
  const count = (request: import("@playwright/test").Request) => {
    if (
      request.method() === "POST" &&
      new URL(request.url()).pathname === `/api/v1/identity${target}`
    )
      writes++;
  };
  page.on("request", count);
  await page.locator("#new-password").fill(value);
  await again.fill(`${value}X`);
  await button(page, submit).click();
  await page.getByText("两次输入的密码不一致，请重新输入。").waitFor();
  assert.ok(await again.evaluate((node) => node === document.activeElement));
  assert.equal(writes, 0);
  await again.fill(value);
  await button(page, submit).click();
  await page.waitForFunction(() => !document.querySelector("#new-password"));
  page.off("request", count);
  assert.equal(writes, 1);
}

async function overview(page: Page, lab: Lab) {
  await page.waitForURL((url) => url.origin === lab.origin && url.pathname === "/account/overview");
  await page.locator(".ac-hero h1 bdi").filter({ hasText: /\S/ }).waitFor();
  if ((page.viewportSize()?.width ?? 0) <= 700) await link(page, "设备与会话").waitFor();
  else if (await button(page, "打开导航").isVisible()) await link(page, "编辑个人资料").waitFor();
  else await link(page, "首页").and(page.locator('[aria-current="page"]')).waitFor();
}

async function security(page: Page, lab: Lab) {
  await navigate(page, "登录与安全");
  await page.waitForURL(`${lab.origin}/account/security`);
  await page.getByRole("button", { name: /^通行密钥/ }).waitFor();
}

async function otp(
  page: Page,
  id: "code" | "new-code",
  digits: string,
  action = id === "new-code" ? "验证并启用" : "验证",
) {
  const field = page.locator(`#${id}`);
  await field.waitFor();
  const slots = page.locator('[data-slot="input-otp-slot"]').filter({ visible: true });
  assert.equal(await slots.count(), 6);
  assert.ok(await field.evaluate((node) => node.getAttribute("autocomplete") === "one-time-code"));
  await field.focus();
  await field.pressSequentially(digits.slice(0, 5));
  const verify = button(page, action);
  assert.ok(await verify.isDisabled());
  await field.pressSequentially(digits.slice(5));
  await page.waitForFunction(
    () =>
      Array.from(document.querySelectorAll('[data-slot="input-otp-slot"]')).filter((x) =>
        x.textContent?.trim(),
      ).length === 6,
  );
  assert.ok((await slots.allTextContents()).join("") === digits);
  assert.ok(await verify.isEnabled());
}

export async function accountBrowser(
  browser: Browser,
  lab: Lab,
  mail: Awaited<ReturnType<typeof startMailCapture>>,
  phase: (phase: string) => void,
  fixtures: AccountFixtures,
) {
  const context = await browser.newContext({ viewport: mobile, colorScheme: "light" });
  context.setDefaultTimeout(6500);
  const page = await context.newPage();
  let email = "new-member@example.test";
  const username = "member_01";
  const phrase = randomBytes(24).toString("base64url");
  const errors: string[] = [];

  context.on("weberror", (e) => errors.push(e.error().name));
  try {
    phase("signup form");
    const start = await page.goto(`${lab.origin}/sign-in`);
    assert.equal(start?.status(), 200);
    await button(page, "使用用户名和密码").waitFor();
    await button(page, "使用 GitHub 继续").waitFor();
    await page.getByText(/自动注册 SEER 账户/).waitFor();
    await button(page, "关联已有账号").click();
    await button(page, "关联 GitHub").waitFor();
    await button(page, "返回登录").click();
    await page.locator("#address:enabled").waitFor();
    await page.evaluate(() => document.fonts.ready);
    console.log("PASS mobile landscape", await checkArtwork(page), "bytes");
    for (const [name, size] of [
      ["wide", { width: 1468, height: 1056 }],
      ["desktop", desktop],
      ["mobile", mobile],
    ] as const) {
      await page.setViewportSize(size);
      await checkArtwork(page);
      await themes(page, `center-${name}`);
      const startY = await button(page, "使用通行密钥").evaluate(
        (node) => node.getBoundingClientRect().y,
      );
      await button(page, "使用用户名和密码").click();
      await page.locator("#password").fill(phrase);
      await button(page, "返回").click();
      await page.locator("#password").waitFor({ state: "detached" });
      await button(page, "使用通行密钥").waitFor();
      await page.evaluate(() => document.fonts.ready);
      const endY = await button(page, "使用通行密钥").evaluate(
        (node) => node.getBoundingClientRect().y,
      );
      assert.ok(Math.abs(startY - endY) < 2, `${name} login methods moved after returning`);
      await button(page, "使用用户名和密码").click();
      assert.ok((await page.locator("#password").inputValue()) === "");
      await safeScreenshot(page, `password-${name}`);
      await button(page, "返回").click();
    }
    await page.locator("#address").fill(email);
    phase("signup dispatch");
    const dispatch = page.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/v1/identity/email/start",
    );
    await button(page, "发送验证码").click();
    const { ticket } = await (await dispatch).json();
    assert.ok(typeof ticket === "string");
    await page.getByRole("heading", { name: "查看邮箱" }).waitFor();
    const confirmation = await mail.waitFor(email, "otp", 10000);
    await otp(page, "code", confirmation.code, "验证并继续");
    await button(page, "验证并继续").click();
    await page.getByRole("heading", { name: "设置用户名" }).waitFor();
    assert.equal(await page.locator("#password").count(), 0);
    await safeScreenshot(page, "register-mobile");
    await page.locator("#username").fill(username);
    phase("signup activation");
    await button(page, "创建账户").click();
    await button(page, "进入个人中心").click();
    await overview(page, lab);
    await page.getByText(`@${username}`, { exact: true }).waitFor();
    const replay = await page.evaluate(
      async (body) => {
        const response = await fetch("/api/v1/identity/email/verify", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify(body),
        });
        return response.status;
      },
      { ticket, code: confirmation.code },
    );
    assert.equal(replay, 400);
    await security(page, lab);
    await page.getByRole("button", { name: /^登录密码/ }).click();
    await page.locator("#new-password").fill(phrase);
    assert.equal(await page.locator("#proof-pw").count(), 0);
    await page.locator("#confirm-password").fill(phrase);
    await button(page, "保存密码").click();
    await page.waitForURL(`${lab.origin}/sign-in`);
    await passwordLogin(page, username, phrase);
    await overview(page, lab);
    await themes(page, "account-mobile");
    await page.setViewportSize(desktop);
    await page.getByRole("heading", { name: "最近活动", exact: true }).waitFor();
    await checkArtwork(page);
    await themes(page, "account-desktop");
    phase("personal profile, applications and activity");
    await portalSettings(page, lab, username);
    await page.setViewportSize(mobile);
    phase("remote logout");
    await remoteLogout(browser, page, lab, username, phrase);
    phase("new device SMTP and consent");
    const alert = await mail.waitFor(email, "new-login", 8000);
    assert.ok(
      !alert.url &&
        [alert.text, alert.html].every(
          (body) => body.includes("Chrome") && body.includes("北京时间"),
        ),
    );
    await navigate(page, "资料授权");
    await button(page, "管理授权 Blog").click();
    const dialog = page.getByRole("dialog");
    await dialog.getByText(/账户标识.*名称和头像/).waitFor();
    await dialog.getByRole("button", { name: "关闭", exact: true }).last().click();
    await dialog.waitFor({ state: "detached" });
    console.log(
      "PASS new device login alert delivered over TLS, reader consent preserved after logout",
    );
    phase("mail change");
    await navigate(page, "首页");
    await overview(page, lab);
    await navigate(page, "个人资料");
    await link(page, "更换邮箱").click();
    email = "confirmed-member@example.test";
    await page.locator("#next-email").fill(email);
    assert.equal(await page.locator("#proof-pw").count(), 0);
    await button(page, "发送确认邮件").click();
    await page.locator("#proof-pw").fill(phrase);
    await page.keyboard.press("Escape");
    await button(page, "发送确认邮件").waitFor();
    assert.equal(await page.locator("#next-email").inputValue(), email);
    await page.waitForFunction(() => document.activeElement?.textContent === "发送确认邮件");
    await button(page, "发送确认邮件").click();
    assert.ok(!(await page.locator("#proof-pw").inputValue()));
    await page.locator("#proof-pw").fill(phrase);
    await button(page, "验证并发送确认邮件").click();
    await page.getByRole("heading", { name: "请查看新邮箱" }).waitFor();
    const change = await mail.waitFor(email, "change", 8000);
    await openMail(page, lab.origin, change, "确认新邮箱");
    await button(page, "确认更换邮箱").click();
    await page.getByRole("heading", { name: "邮箱已更新" }).waitFor();
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    assert.equal(new URL(page.url()).hash, "");
    await page.getByRole("link", { name: "前往登录" }).click();
    await passwordLogin(page, email, phrase);
    await overview(page, lab);
    await security(page, lab);
    await themes(page, "security-mobile");
    await page.setViewportSize(desktop);
    await page.getByRole("heading", { name: "登录与安全", exact: true }).waitFor();
    await themes(page, "security-desktop");
    await page.getByRole("link", { name: "安全检查", exact: true }).click();
    await page.getByRole("heading", { name: "安全检查", exact: true }).waitFor();
    await themes(page, "check-desktop");
    await page.setViewportSize(mobile);
    await themes(page, "check-mobile");
    await security(page, lab);
    await page.setViewportSize(mobile);
    console.log("PASS V07 change address, old-session retirement and confirmed email login");
    await githubCancel(page, lab, email, phrase, phase);
    await fixtures.ageSession(email);
    await credentialBrowser(page, lab, phrase, username, phase, fixtures);
    phase("reset link");
    const recovery = await context.newPage();
    await recovery.goto(`${lab.origin}/forgot-password`);
    await recovery.locator("#address").waitFor();
    await safeScreenshot(recovery, "forgot-mobile");
    await recovery.locator("#address").fill(email);
    await button(recovery, "发送重置链接").click();
    const mailReset = await mail.waitFor(email, "reset", 8000);
    await openMail(recovery, lab.origin, mailReset, "重设密码");
    await recovery.locator("#new-password").waitFor();
    assert.equal(new URL(recovery.url()).hash, "");
    await confirmPassword(recovery, randomBytes(20).toString("hex"), "保存新密码");
    await recovery.waitForURL(`${lab.origin}/sign-in?mode=password`);
    await recovery.locator("#password").waitFor();
    await page.reload();
    await page.waitForURL(`${lab.origin}/sign-in`);
    await recovery.goto(mailReset.url);
    await recovery.getByRole("heading", { name: "链接已失效" }).waitFor();
    assert.equal(await recovery.locator("#new-password").count(), 0);
    await recovery.goto(change.url);
    await recovery.getByRole("heading", { name: "链接已失效" }).waitFor();
    assert.equal(errors.length, 0);
    console.log(
      "PASS V07 TLS SMTP, explicit activation, username, reset, revoked session, expired link",
    );
  } finally {
    await context.close();
  }
}

async function portalSettings(page: Page, lab: Lab, username: string) {
  await navigate(page, "个人资料");
  assert.equal(await page.locator("#handle").inputValue(), username);
  await page.locator("#display-name").fill("个人中心测试");
  await button(page, "保存").click();
  await page.getByText("个人资料已更新。").waitFor();
  await page.getByRole("button", { name: /^登录提醒.*未开启/ }).click();
  const alerts = page.getByRole("button", { name: /^登录提醒.*已开启/ });
  await alerts.waitFor();
  await page.reload();
  await alerts.waitFor();
  await navigate(page, "首页");
  await overview(page, lab);
  await page.getByRole("heading", { name: "个人中心测试" }).waitFor();

  await navigate(page, "应用");
  const search = page.getByRole("searchbox", { name: "搜索应用" });
  await button(page, "收藏 Blog").waitFor();
  assert.equal(await page.getByText(/已登录|Blog-admin|Directory/).count(), 0);
  await search.fill("missing-test-app");
  await page.getByText("没有匹配的应用，试试更换关键词或切换分类").waitFor();
  await search.fill("blog");
  await button(page, "收藏 Blog").click();
  await button(page, "取消收藏 Blog").waitFor();
  await page.reload();
  await button(page, "已收藏").click();
  await button(page, "取消收藏 Blog").waitFor();
  await safeScreenshot(page, "apps-desktop");

  await navigate(page, "账户活动");
  await button(page, "登录").click();
  await button(page, "筛选").click();
  await page.getByLabel("操作类型").selectOption("password");
  await page.getByLabel("操作结果").selectOption("allowed");
  await button(page, "查看结果").click();
  await page
    .getByRole("button", { name: /使用密码登录.*Chrome.*成功/ })
    .first()
    .click();
  await page.getByRole("dialog").getByText("密码", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await navigate(page, "首页");
  await overview(page, lab);
  console.log(
    "PASS saved profile, alerts and favorite, filtered login history and opened device details",
  );
}

async function credentialBrowser(
  page: Page,
  lab: Lab,
  phrase: string,
  username: string,
  phase: (name: string) => void,
  { keepFinalBackup, setManagerLock }: AccountFixtures,
) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send("WebAuthn.enable");
  const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
    options: {
      protocol: "ctap2",
      transport: "internal",
      hasResidentKey: true,
      hasUserVerification: true,
      isUserVerified: true,
      automaticPresenceSimulation: true,
    },
  });
  const credentials = async () =>
    (await cdp.send("WebAuthn.getCredentials", { authenticatorId })).credentials;

  const openKeys = () => page.getByRole("button", { name: /^通行密钥/ }).click();
  async function submit(name: string, action: string, expected: number) {
    const res = page
      .waitForResponse((r) => r.url() === `${lab.origin}/api/v1/identity/${action}`)
      .then((r) => ({ status: r.status() }));
    await button(page, name).click();
    const result = await res;
    if (result.status !== expected) phase(`${action} HTTP ${result.status}`);
    assert.equal(result.status, expected);
    return result;
  }
  try {
    phase("passkey setup");
    await openKeys();
    await page.locator("#key-name").fill("测试电脑");
    await button(page, "继续").click();
    await page.locator("#proof-pw").fill(phrase);
    phase("passkey creation");
    await submit("验证并继续", "passkey/register", 201);
    await page.getByRole("heading", { name: "已添加登录方式" }).waitFor();
    await button(page, "完成").click();
    await page.getByRole("button", { name: /^通行密钥.*测试电脑/ }).waitFor();
    assert.equal(
      await page.evaluate(async () => (await (await fetch("/api/v1/me/profile")).json()).passkeys),
      1,
    );
    const first = (await credentials())[0];
    assert.ok(first?.isResidentCredential);
    assert.equal(first.rpId, new URL(lab.origin).hostname);
    phase("sign out before passkey authentication");
    // The menu button is server-rendered. Wait for the new page's client effect
    // before clicking it, so a slow hydration cannot swallow the click.
    const [apps] = await Promise.all([
      page.waitForResponse((r) => r.url() === `${lab.origin}/api/v1/me/apps`),
      navigate(page, "首页"),
    ]);
    assert.equal(apps.status(), 200);
    await overview(page, lab);
    await button(page, "打开导航").click();
    await page.getByRole("dialog").getByRole("button", { name: "退出", exact: true }).click();
    await button(page, "退出当前设备").click();
    await page.waitForURL(`${lab.origin}/sign-in`);
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    phase("passkey authentication");
    await submit("使用通行密钥", "passkey/login", 200);
    await overview(page, lab);
    const devices = await page.evaluate(
      async () => (await (await fetch("/api/v1/me/sessions")).json()).items.length,
    );
    assert.equal(devices, 1);
    await security(page, lab);
    const second = (await credentials())[0];
    assert.ok(second && second.signCount > first.signCount);
    phase("MFA setup");
    await page.getByRole("button", { name: /^一次性密码/ }).click();
    await page.locator("#proof-pw").fill(phrase);
    await button(page, "生成二维码").click();
    const { device, backup } = await enrollDevice(page);
    phase("passkey with locked MFA");
    await setManagerLock(username, true);
    await submit("使用通行密钥", "passkey/login", 202);
    await page.waitForURL((url) => url.pathname === "/sign-in/factor");
    await page.getByText("当前没有可用的验证方式，请稍后再试。").waitFor();
    assert.equal(await page.locator("#code").count(), 0);
    assert.equal(await button(page, "验证").count(), 0);
    const original = page.url();
    await link(page, "使用恢复码").click();
    await page.getByText("找不到恢复码？").click();
    await page.getByText(/请联系管理员核实账户归属/).waitFor();
    // A lock hides all methods. Also check a lock taking effect after the
    // form was rendered, without relying on the UI to enforce the lockout.
    await setManagerLock(username, false);
    await button(page, "返回双重验证").click();
    await page.locator("#code").waitFor();
    assert.ok(page.url() === original);
    await themes(page, "factor-mobile");
    await page.setViewportSize(desktop);
    await themes(page, "factor-desktop");
    await page.setViewportSize(mobile);
    await setManagerLock(username, true);
    assert.equal(await button(page, "改用安全密钥").count(), 0);
    await otp(page, "code", device.generate());
    await submit("验证", "complete-login", 429);
    await page.getByText("尝试次数过多，请稍后再试。").waitFor();
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    await setManagerLock(username, false);
    phase("manager with passkey and MFA");
    await page.goto(`${lab.manager}/login`);
    await submit("使用通行密钥", "passkey/login", 202);
    await page.waitForURL((url) => url.pathname === "/sign-in/factor");
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    await otp(page, "code", device.generate());
    phase("manager MFA completion");
    await button(page, "验证").click();
    await page.waitForURL((url) => url.pathname === "/consent");
    phase("manager profile consent");
    await button(page, "允许并继续").waitFor();
    if (await page.getByRole("switch", { name: "名称和头像" }).count())
      await page.getByRole("switch", { name: "名称和头像" }).check();
    await button(page, "允许并继续").click();
    await page.waitForURL(`${lab.manager}/account`);
    assert.equal(await page.locator("body").innerText(), "authorized");
    phase("manager security check");
    await page.goto(`${lab.origin}/account/security`);
    await page.getByRole("button", { name: /^通行密钥.*测试电脑/ }).waitFor();
    await page.getByRole("link", { name: "安全检查", exact: true }).click();
    await page.getByText(/^还剩 [0-9]+ 个$/).waitFor();
    await themes(page, "check-mfa");
    await page.goto(`${lab.origin}/account/security`);
    phase("passkey removal");
    await openKeys();
    const keyRow = page
      .getByRole("dialog", { name: "通行密钥", exact: true })
      .getByRole("listitem")
      .filter({ hasText: "测试电脑" });
    await keyRow.getByRole("button", { name: "移除", exact: true }).click();
    await button(page, "确认移除").click();
    await page.locator("#proof-pw").fill(phrase);
    await page.locator("#proof-code").fill(device.generate({ timestamp: Date.now() + 30000 }));
    await submit("验证并移除", "passkey/remove", 200);
    await page.getByRole("button", { name: /^通行密钥.*添加/ }).waitFor();
    assert.equal((await page.goto(`${lab.manager}/account`))?.status(), 403);
    await page.goto(`${lab.origin}/account/security`);
    console.log("PASS V09 locked MFA denied, Passkey and TOTP manager consent, revoked on removal");
    console.log(
      "PASS V08 WebAuthn resident registration, verified sign-in, counter update and removal",
    );
    phase("device loss");
    await keepFinalBackup(username);
    const other = await page.context().newPage();
    await other.goto(`${lab.origin}/recover`);
    await other.locator("#account").waitFor();
    await safeScreenshot(other, "recover-mobile");
    await other.locator("#account").fill(username);
    await other.locator("#proof-pw").fill(phrase);
    await other.locator("#backup-code").fill(backup);
    await button(other, "设置新验证器").click();
    phase("last backup preview");
    await other.getByRole("heading", { name: "保存续接码" }).waitFor();
    const continuation = await other.locator("#continuation").innerText();
    assert.ok(/^[\w-]{43}$/.test(continuation));
    assert.ok(await other.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    const proceed = button(other, "我已保存，继续设置");
    assert.ok(await proceed.isDisabled());
    await button(other, "复制续接码").click();
    await other.getByText(/已复制续接码|无法使用剪贴板/).waitFor();
    assert.ok(await proceed.isDisabled());
    await other.getByRole("checkbox", { name: "我已单独保存续接码" }).check();
    await proceed.click();
    await other.getByRole("heading", { name: "确认新验证器" }).waitFor();
    await other.route(
      "**/api/v1/identity/factor/cancel",
      (route) => route.fulfill({ status: 503, json: { code: "unavailable" } }),
      { times: 1 },
    );
    await button(other, "取消设置").click();
    await other.getByText("无法确认设置是否已取消，请稍后重试。").waitFor();
    await button(other, "取消设置").click();
    await other.waitForURL(`${lab.origin}/sign-in`);
    phase("resume after cancellation");
    await other.clock.install({ time: new Date(Date.now() + 290_000) });
    await other.goto(`${lab.origin}/recover`);
    await button(other, "使用续接码").click();
    await other.locator("#account").fill(username);
    await other.locator("#proof-pw").fill(phrase);
    await other.locator("#continuation-code").fill(continuation);
    await button(other, "继续恢复").click();
    await other.getByRole("heading", { name: "确认新验证器" }).waitFor();
    // Move only the page clock past the deadline while the request is in flight.
    let overBoundary = false;
    await other.route(
      "**/api/v1/identity/factor/confirm",
      async (route) => {
        try {
          await other.clock.fastForward(12_000);
          await other.getByText("正在等待确认结果…").waitFor({ timeout: 2000 });
          overBoundary = true;
          await route.continue();
        } catch {
          phase("waiting for delayed confirmation");
          await route.abort().catch(() => {});
        }
      },
      { times: 1 },
    );
    await page.reload();
    await page.waitForURL(`${lab.origin}/sign-in`);
    phase("replacement activation");
    const next = await enrollDevice(other);
    assert.ok(next.backup !== backup && overBoundary);
    console.log(
      "PASS V09 final recovery code, failed cancellation, resumption and delayed confirmation",
    );
    await other.clock.setSystemTime(new Date());
    await other.close();
    phase("password with replacement MFA");
    await passwordLogin(page, username, phrase);
    await otp(page, "code", next.device.generate());
    await submit("验证", "complete-login", 200);
    await overview(page, lab);
    console.log(
      "PASS V09 first verification, MFA after WebAuthn, lost device, replacement, password login with MFA",
    );
  } finally {
    await cdp.detach();
  }
}

async function enrollDevice(page: Page) {
  await page.getByRole("heading", { name: /^(确认新验证器|开启双重验证)$/ }).waitFor();
  await page.getByText("手动输入设置密钥", { exact: true }).click();
  const key = await page.locator("details code").innerText();
  const device = new TOTP({ secret: Secret.fromBase32(key) });
  await page.getByAltText("设置验证器的二维码").evaluate((node: HTMLImageElement) => node.decode());
  const remaining = 30_000 - (Date.now() % 30_000);
  if (remaining < 2000) await new Promise((resolve) => setTimeout(resolve, remaining + 100));
  await otp(page, "new-code", device.generate({ timestamp: Date.now() - 30000 }));
  await button(page, "验证并启用").click();
  const codes = page.getByRole("list", { name: "一次性恢复码" }).locator("code");
  const backup = await codes.first().innerText();
  assert.ok((await codes.count()) >= 8);
  assert.ok(await button(page, "我已保存，重新登录").isDisabled());
  await page.getByRole("checkbox", { name: "我已妥善保存这些恢复码" }).check();
  await button(page, "我已保存，重新登录").click();
  await page.waitForURL((url) => url.pathname === "/sign-in");
  return { device, backup };
}

async function githubCancel(
  page: Page,
  lab: Lab,
  email: string,
  phrase: string,
  phase: (name: string) => void,
) {
  phase("GitHub cancellation");
  const unboundSession = () =>
    page.evaluate(async () => {
      const response = await fetch("/api/v1/me/profile");
      const info = await response.json();
      return response.ok &&
        info.github === false &&
        info.githubAvailable === true &&
        info.connections.some(
          (c: { id: string; enabled: boolean; bound: boolean }) =>
            c.id === "github" && c.enabled && !c.bound,
        ) &&
        info.confirmed === true &&
        info.password === true &&
        typeof info.context === "string"
        ? info.context
        : null;
    });
  const initial = await unboundSession();
  assert.ok(initial);
  let intercepted = false;
  await page.route("https://github.com/login/oauth/authorize**", async (route) => {
    const start = new URL(route.request().url());
    const callback = new URL(start.searchParams.get("redirect_uri") ?? "about:blank");
    if (
      callback.origin !== lab.origin ||
      callback.pathname !== "/api/v1/identity/github/callback" ||
      !start.searchParams.get("code_challenge") ||
      !start.searchParams.get("state") ||
      start.searchParams.get("code_challenge_method") !== "S256"
    )
      return route.abort();
    intercepted = true;
    callback.searchParams.set("state", start.searchParams.get("state") ?? "");
    callback.searchParams.set("iss", "https://github.com/login/oauth");
    callback.searchParams.set("error", "access_denied");
    await route.fulfill({ status: 302, headers: { location: callback.href } });
  });
  const start = async () => {
    await page.getByRole("button", { name: /^GitHub.*关联后/ }).click();
    await button(page, "继续验证").click();
    await page.getByRole("heading", { name: "验证已有账户" }).waitFor();
    await button(page, "使用已验证的邮箱").waitFor();
    assert.equal(await button(page, "使用 GitHub 继续").count(), 0);
    assert.equal(await button(page, "创建账户").count(), 0);
  };
  await start();
  await button(page, "使用已验证的邮箱").click();
  const ticket = new URL(page.url()).searchParams.get("ticket");
  assert.ok(ticket);
  await page.locator("#address").fill(email);
  // Even an unexpected signup response must not turn verification into registration.
  const endpoint = `${lab.origin}/api/v1/identity/email/start`;
  await page.route(endpoint, (route) => route.fulfill({ json: { signup: true } }), { times: 1 });
  const sent = page.waitForRequest(endpoint);
  await button(page, "发送邮箱验证码").click();
  assert.deepEqual((await sent).postDataJSON(), { email, linkTicket: ticket, loginOnly: true });
  await page.locator('[data-slot="alert"]').waitFor();
  assert.equal(await button(page, "创建账户").count(), 0);
  await button(page, "取消").click();
  await page.waitForURL(`${lab.origin}/account/security`);
  assert.ok(initial === (await unboundSession()));
  await start();
  await button(page, "使用用户名和密码").click();
  await page.locator("#email").fill(email);
  await page.locator("#password").fill(phrase);
  await button(page, "验证已有账户").click();
  await button(page, "前往 GitHub 授权").click();
  await page.getByRole("heading", { name: "已取消授权" }).waitFor();
  assert.ok(intercepted);
  assert.ok(initial === (await unboundSession()));
  await page.getByRole("link", { name: "返回登录与安全" }).click();
  await page.getByRole("button", { name: /^GitHub.*关联后/ }).waitFor();
  console.log(
    "PASS V08 intercepted GitHub cancellation, S256 and active binding session unchanged",
  );
}

async function remoteLogout(
  browser: Browser,
  page: Page,
  lab: Lab,
  username: string,
  phrase: string,
) {
  const remote = await browser.newPage();
  remote.setDefaultTimeout(6500);
  try {
    await remote.goto(`${lab.origin}/sign-in`);
    await passwordLogin(remote, username, phrase);
    await overview(remote, lab);
    await remote.goto(`${lab.reader}/login`);
    await button(remote, "允许并继续").waitFor();
    if (await remote.getByRole("switch", { name: "名称和头像" }).count())
      await remote.getByRole("switch", { name: "名称和头像" }).check();
    await button(remote, "允许并继续").click();
    await remote.waitForURL(`${lab.reader}/account`);
    await page.reload();
    await link(page, "设备与会话").click();
    await page.waitForURL(`${lab.origin}/account/sessions`);
    const remoteDevice = page
      .getByRole("button", { name: /^Chrome · / })
      .filter({ hasNotText: "本机" });
    await remoteDevice.waitFor();
    assert.equal(await page.getByRole("button", { name: /^Chrome · / }).count(), 2);
    await safeScreenshot(page, "devices-mobile");
    await remoteDevice.click();
    await page.getByRole("dialog").getByText(/Blog/).waitFor();
    await button(page, "确认退出").click();
    await page.locator("#proof-pw").fill(phrase);
    await button(page, "验证并退出").click();
    await page.getByRole("dialog").waitFor({ state: "detached" });
    await page.getByText(/无法确认应用内是否已退出/).waitFor();
    const access = await remote.reload();
    assert.equal(access?.status(), 401);
    await remote.goto(`${lab.origin}/account/security`);
    await remote.waitForURL(`${lab.origin}/sign-in`);

    await page.getByText("没有其他已登录的设备").waitFor();
    assert.equal(await page.getByRole("button", { name: /^Chrome · .*本机/ }).count(), 1);
    assert.equal(
      await page.evaluate(
        async () => (await (await fetch("/api/v1/me/sessions")).json()).items.length,
      ),
      1,
    );
    console.log("PASS V08 remote device withdrawal, reader back-channel and original device kept");
  } finally {
    await remote.close();
  }
}
