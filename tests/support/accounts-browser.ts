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
const tab = (page: Page, name: string) => page.getByRole("tab", { name, exact: true });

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
  await button(page, "切换到深色模式").click();
  await button(page, "切换到浅色模式").waitFor();
  await page.locator("html.dark").waitFor();
  await safeScreenshot(page, `${name}-dark`);
  await button(page, "切换到浅色模式").click();
  await page.locator("html:not(.dark)").waitFor();
}

async function checkArtwork(page: Page) {
  const received = await page.locator(".auth-landscape").evaluate(async (node) => {
    const url = getComputedStyle(node).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
    if (!url || new URL(url).origin !== location.origin) return;
    const img = new Image();
    img.src = url;
    await img.decode();
    const item = performance.getEntriesByName(url)[0] as PerformanceResourceTiming | undefined;
    const { width, height } = node.getBoundingClientRect();
    return {
      local: new URL(url).pathname.startsWith("/visuals/"),
      bytes: item?.encodedBodySize,
      sharp: width > 0 && height > 0 && img.naturalWidth >= width && img.naturalHeight >= height,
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
  await page.getByText("两次输入的密码不一致，请重新确认。").waitFor();
  assert.ok(await again.evaluate((node) => node === document.activeElement));
  assert.equal(writes, 0);
  await again.fill(value);
  await button(page, submit).click();
  await page.waitForFunction(() => !document.querySelector("#new-password"));
  page.off("request", count);
  assert.equal(writes, 1);
}

async function overview(page: Page, lab: Lab) {
  await page.waitForURL(`${lab.origin}/account/overview`);
  await link(page, "查看个人资料").waitFor();
  await link(page, "概览").and(page.locator('[aria-current="page"]')).waitFor();
}

async function security(page: Page, lab: Lab) {
  await link(page, "安全").click();
  await page.waitForURL(`${lab.origin}/account/security`);
  await page.getByRole("button", { name: /^通行密钥/ }).waitFor();
}

async function otp(page: Page, id: "code" | "new-code", digits: string) {
  const field = page.locator(`#${id}`);
  await field.waitFor();
  const slots = page.locator('[data-slot="input-otp-slot"]:visible');
  assert.equal(await slots.count(), 6);
  assert.ok(await field.evaluate((node) => node.getAttribute("autocomplete") === "one-time-code"));
  await field.focus();
  await field.pressSequentially(digits.slice(0, 5));
  const verify = page.getByRole("button", { name: /^验证并(启用|继续|登录)$/ });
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
  const shifts: number[] = [];
  context.on("weberror", (e) => errors.push(e.error().name));
  try {
    phase("signup form");
    const start = await page.goto(`${lab.origin}/sign-in`);
    assert.equal(start?.status(), 200);
    await tab(page, "密码登录").waitFor();
    await button(page, "使用 GitHub 登录").waitFor();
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
      const tabY = () =>
        page.getByRole("tablist").evaluate((node) => node.getBoundingClientRect().y);
      const top = await tabY();
      await page.locator("#password").fill(phrase);
      await tab(page, "通行密钥").click();
      await button(page, "选择通行密钥").waitFor();
      await page.locator("#password").waitFor({ state: "detached" });
      await page.locator("#email").waitFor({ state: "detached" });
      await page.evaluate(() => document.fonts.ready);
      const shift = (await tabY()) - top;
      shifts.push(shift);
      await safeScreenshot(page, `passkey-${name}`);
      await tab(page, "密码登录").click();
      await page.locator("#email").waitFor();
      assert.ok((await page.locator("#password").inputValue()) === "");
      await link(page, "创建账户").click();
      await page.waitForURL(`${lab.origin}/sign-up`);
      await page.locator("#username").waitFor();
      await page.locator("#address").waitFor();
      assert.equal(await page.locator("#password").count(), 0);
      await safeScreenshot(page, `register-${name}`);
      if (name !== "mobile") {
        await link(page, "已有账户，去登录").click();
        await page.locator("#email").waitFor();
        await page.locator("#username").waitFor({ state: "detached" });
      }
    }
    await page.getByRole("checkbox", { name: "已阅读并同意使用条款和隐私说明" }).check();
    await page.locator("#username").fill(username);
    await page.locator("#address").fill(email);
    phase("signup dispatch");
    await button(page, "发送确认邮件").click();
    await page.getByRole("heading", { name: "请检查你的邮箱" }).waitFor();
    const confirmation = await mail.waitFor(email, "verify", 8000);
    phase("signup activation");
    await openMail(page, lab.origin, confirmation, "确认邮箱并继续");
    await page.locator("#new-password").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(await page.locator("#activation-username").inputValue(), username);
    await confirmPassword(page, phrase, "创建账户");
    await page.getByRole("heading", { name: "账户已创建" }).waitFor();
    await page.getByRole("link", { name: "前往登录" }).click();
    await page.locator("#email").fill(username);
    await page.locator("#password").fill(phrase);
    await button(page, "登录").click();
    await overview(page, lab);
    await themes(page, "account-mobile");
    await page.setViewportSize(desktop);
    await page.getByRole("heading", { name: "在线设备", exact: true }).waitFor();
    await themes(page, "account-desktop");
    await page.setViewportSize(mobile);
    phase("remote logout");
    await remoteLogout(browser, page, lab, username, phrase);
    phase("mail change");
    await link(page, "概览").click();
    await overview(page, lab);
    await link(page, "查看个人资料").click();
    await page.getByRole("link", { name: /^当前邮箱/ }).click();
    email = "confirmed-member@example.test";
    await page.locator("#next-email").fill(email);
    await page.locator("#proof-pw").fill(phrase);
    await button(page, "发送确认邮件").click();
    await page.getByRole("heading", { name: "请查看新邮箱" }).waitFor();
    const change = await mail.waitFor(email, "change", 8000);
    await openMail(page, lab.origin, change, "确认新邮箱");
    await button(page, "确认更换").click();
    await page.getByRole("heading", { name: "邮箱已更新" }).waitFor();
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    assert.equal(new URL(page.url()).hash, "");
    await page.getByRole("link", { name: "前往登录" }).click();
    await page.locator("#email").fill(email);
    await page.locator("#password").fill(phrase);
    await button(page, "登录").click();
    await overview(page, lab);
    await security(page, lab);
    await themes(page, "security-mobile");
    await page.setViewportSize(desktop);
    await page.getByRole("heading", { name: "登录与安全", exact: true }).waitFor();
    await themes(page, "security-desktop");
    await page.setViewportSize(mobile);
    console.log("PASS V07 change address, old-session retirement and confirmed email login");
    await githubCancel(page, lab, phrase, phase);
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
    await openMail(recovery, lab.origin, mailReset, "重置密码");
    await recovery.locator("#new-password").waitFor();
    assert.equal(new URL(recovery.url()).hash, "");
    await confirmPassword(recovery, randomBytes(20).toString("hex"), "更新密码");
    await recovery.getByRole("heading", { name: "密码已重置" }).waitFor();
    await page.reload();
    await page.waitForURL(`${lab.origin}/sign-in`);
    await recovery.goto(mailReset.url);
    await recovery.getByRole("heading", { name: "链接已失效" }).waitFor();
    assert.equal(await recovery.locator("#new-password").count(), 0);
    await recovery.goto(confirmation.url);
    await recovery.getByRole("heading", { name: "链接已失效" }).waitFor();
    assert.equal(errors.length, 0);
    console.log(
      "PASS V07 TLS SMTP, explicit activation, username, reset, revoked session, expired link",
    );
    phase("tab geometry");
    assert.ok(shifts.length === 3 && shifts.every((d) => Math.abs(d) < 2));
  } finally {
    await context.close();
  }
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
  const login = () => tab(page, "通行密钥").click();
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
    await page.locator("#proof-pw").fill(phrase);
    phase("passkey creation");
    await submit("在设备上继续", "passkey/register", 201);
    await page.getByRole("button", { name: /^通行密钥.*用指纹、面容或锁屏密码登录/ }).waitFor();
    assert.equal(
      await page.evaluate(async () => (await (await fetch("/api/v1/me/profile")).json()).passkeys),
      1,
    );
    const first = (await credentials())[0];
    assert.ok(first?.isResidentCredential);
    assert.equal(first.rpId, new URL(lab.origin).hostname);
    phase("passkey authentication");
    await link(page, "概览").click();
    await button(page, "退出登录").click();
    await button(page, "退出当前设备").click();
    await page.waitForURL(`${lab.origin}/sign-in`);
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    await login();
    await submit("选择通行密钥", "passkey/login", 200);
    await overview(page, lab);
    const devices = await page.evaluate(
      async () => (await (await fetch("/api/v1/me/sessions")).json()).items.length,
    );
    assert.equal(devices, 1);
    await security(page, lab);
    const second = (await credentials())[0];
    assert.ok(second && second.signCount > first.signCount);
    phase("MFA setup");
    await page.getByRole("button", { name: /^验证器/ }).click();
    await page.locator("#proof-pw").fill(phrase);
    await button(page, "生成二维码").click();
    const { device, backup } = await enrollDevice(page);
    phase("passkey with locked MFA");
    await setManagerLock(username, true);
    await login();
    await submit("选择通行密钥", "passkey/login", 202);
    await page.waitForURL((url) => url.pathname === "/sign-in/factor");
    await page.locator("#code").waitFor();
    const original = page.url();
    await link(page, "无法使用验证器？用恢复码重新绑定").click();
    await page.getByText("找不到恢复码？").click();
    await page.getByText(/请联系管理员核实账户归属/).waitFor();
    await button(page, "返回双重验证").click();
    await page.locator("#code").waitFor();
    assert.ok(page.url() === original);
    await themes(page, "factor-mobile");
    await page.setViewportSize(desktop);
    await themes(page, "factor-desktop");
    await page.setViewportSize(mobile);
    await otp(page, "code", device.generate());
    await submit("验证并登录", "complete-login", 429);
    await page.getByText("尝试次数过多，请稍后再试。").waitFor();
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    await setManagerLock(username, false);
    phase("manager with passkey and MFA");
    await page.goto(`${lab.manager}/login`);
    await login();
    await submit("选择通行密钥", "passkey/login", 202);
    await page.waitForURL((url) => url.pathname === "/sign-in/factor");
    assert.equal(await page.evaluate(async () => (await fetch("/api/v1/me/sessions")).status), 403);
    await otp(page, "code", device.generate());
    await button(page, "验证并继续").click();
    await button(page, "允许并继续").click();
    await page.waitForURL(`${lab.manager}/account`);
    assert.equal(await page.locator("body").innerText(), "authorized");
    await page.goto(`${lab.origin}/account/security`);
    await page.getByRole("button", { name: /^通行密钥.*用指纹、面容或锁屏密码登录/ }).waitFor();
    phase("passkey removal");
    await openKeys();
    const keyRow = page
      .getByRole("dialog", { name: "通行密钥", exact: true })
      .getByRole("listitem")
      .filter({ hasText: "测试电脑" });
    await keyRow.getByRole("button", { name: "移除", exact: true }).click();
    await page.locator("#proof-pw").fill(phrase);
    await page.locator("#proof-code").fill(device.generate({ timestamp: Date.now() + 30000 }));
    await submit("确认移除", "passkey/remove", 200);
    await page.getByRole("button", { name: /^通行密钥.*未添加/ }).waitFor();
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
    await other.getByRole("heading", { name: "验证新设备" }).waitFor();
    await other.route(
      "**/api/v1/identity/factor/cancel",
      (route) => route.fulfill({ status: 503, json: { code: "unavailable" } }),
      { times: 1 },
    );
    await button(other, "取消设置").click();
    await other.getByText("暂时无法取消，请稍后重试。").waitFor();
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
    await other.getByRole("heading", { name: "验证新设备" }).waitFor();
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
    await page.locator("#email").fill(username);
    await page.locator("#password").fill(phrase);
    await button(page, "登录").click();
    await otp(page, "code", next.device.generate());
    await submit("验证并登录", "complete-login", 200);
    await overview(page, lab);
    console.log(
      "PASS V09 first verification, MFA after WebAuthn, lost device, replacement, password login with MFA",
    );
  } finally {
    await cdp.detach();
  }
}

async function enrollDevice(page: Page) {
  await page.getByRole("heading", { name: "验证新设备" }).waitFor();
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

async function githubCancel(page: Page, lab: Lab, phrase: string, phase: (name: string) => void) {
  phase("GitHub cancellation");
  const unboundSession = () =>
    page.evaluate(async () => {
      const response = await fetch("/api/v1/me/profile");
      const info = await response.json();
      return response.ok &&
        info.github === false &&
        info.githubAvailable === true &&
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
  await page.getByRole("button", { name: /^GitHub/ }).click();
  await page.locator("#proof-pw").fill(phrase);
  await button(page, "前往 GitHub 授权").click();
  await page.getByRole("heading", { name: "已取消 GitHub 授权" }).waitFor();
  assert.ok(intercepted);
  assert.ok(initial === (await unboundSession()));
  await page.goto(`${lab.origin}/account/security`);
  await page.getByRole("button", { name: /GitHub.*未绑定/ }).waitFor();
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
    await remote.goto(`${lab.reader}/login`);
    await remote.locator("#email").fill(username);
    await remote.locator("#password").fill(phrase);
    await button(remote, "登录并继续").click();
    await button(remote, "允许并继续").click();
    await remote.waitForURL(`${lab.reader}/account`);
    await page.reload();
    await link(page, "设备").click();
    await page.waitForURL(`${lab.origin}/account/sessions`);
    const remoteDevice = page
      .getByRole("button", { name: /^Chrome · / })
      .filter({ hasNotText: "本机" });
    await remoteDevice.waitFor();
    assert.equal(await page.getByRole("button", { name: /^Chrome · / }).count(), 2);
    await safeScreenshot(page, "devices-mobile");
    await remoteDevice.click();
    await button(page, "退出此设备").click();
    await page.locator("#proof-pw").fill(phrase);
    await button(page, "确认退出").click();
    await page.getByRole("heading", { name: "已退出所选设备" }).waitFor();
    await page.getByText(/本地退出状态尚未确认/).waitFor();
    const access = await remote.reload();
    assert.equal(access?.status(), 401);
    await remote.goto(`${lab.origin}/account/security`);
    await remote.waitForURL(`${lab.origin}/sign-in`);
    await button(page, "返回设备列表").click();
    await page.getByText("没有其他在线设备").waitFor();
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
