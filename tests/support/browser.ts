import assert from "node:assert/strict";
import type { Browser, BrowserContext, Page } from "@playwright/test";
import type { Person } from "./fixtures";
import type { Lab } from "./https";
import type { startSite } from "./site";

type Site = Awaited<ReturnType<typeof startSite>>;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

async function pageAt(page: Page, origin: string, path: string) {
  await page.waitForURL((url) => url.origin === origin && url.pathname === path);
  const url = new URL(page.url());
  if (["/sign-in", "/challenge", "/consent"].includes(path)) {
    assert.deepEqual([...url.searchParams.keys()], ["flow"]);
    assert.match(url.searchParams.get("flow") ?? "", /^[\w-]{24}$/);
    await page.getByRole("button", { name: /继续/ }).waitFor();
  } else assert.equal(url.search, "");
}

async function layout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const landscape = page.locator(".auth-landscape");
  assert.equal(await landscape.count(), 1);
  const request = (await page.locator(".request-shell").count()) > 0;
  if (!request || (page.viewportSize()?.width ?? 0) > 800) {
    await landscape.evaluate(async (scene) => {
      const image = new Image();
      const src = getComputedStyle(scene).backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
      if (!src || !new URL(src).pathname.match(/^\/visuals\/[a-h]\.png$/))
        throw new Error("Missing visual");
      image.src = src;
      await image.decode();
      if (image.naturalWidth !== 734 || image.naturalHeight !== 1056)
        throw new Error("Unexpected artwork dimensions");
    });
  }
  const metrics = await page.evaluate(() => {
    const scene = document.querySelector(".auth-landscape")?.getBoundingClientRect();
    const form = document.querySelector(".auth-content")?.getBoundingClientRect();
    const bounds = document.querySelector(".auth-area")?.getBoundingClientRect();
    if (!scene || !form || !bounds) throw new Error("Expected a complete layout");
    const offGrid: number[] = [];
    for (const field of document.querySelectorAll(
      '[data-slot="input-group"],[data-slot="tabs-list"],.submit-action',
    )) {
      const box = field.getBoundingClientRect();
      if (box.width > 0 && (Math.abs(box.width - form.width) > 1 || Math.abs(box.x - form.x) > 1))
        offGrid.push(box.width, box.x - form.x);
    }
    return {
      offGrid,
      width: innerWidth,
      sceneWidth: scene.width,
      sceneHeight: scene.height,
      top: bounds.top,
      left: bounds.left,
      formWidth: form.width,
      center: form.x + form.width / 2,
      brand: document.fonts.check('500 36px "Google Sans Flex Variable"', "SEER Authority"),
    };
  });
  if (metrics.offGrid.length) console.log("Misalignment", name, metrics.offGrid);
  assert.deepEqual(metrics.offGrid, []);
  assert.ok(metrics.brand);
  assert.ok(metrics.formWidth <= (request ? 478.5 : metrics.width > 800 ? 392.5 : 444.5));
  if (request) {
    assert.equal(metrics.sceneWidth, metrics.width <= 800 ? 0 : metrics.width);
    assert.ok(Math.abs(metrics.center - metrics.width / 2) < 1);
  } else if (metrics.width >= 960) {
    assert.equal(metrics.left, metrics.width / 2);
    assert.ok(Math.abs(metrics.center - metrics.width * 0.75) < 1);
    assert.equal(metrics.sceneWidth, metrics.width / 2);
  } else {
    assert.equal(metrics.top, metrics.sceneHeight);
    assert.ok(Math.abs(metrics.center - metrics.width / 2) < 1);
  }
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
  if (process.env.P0_SCREENSHOTS === "1") {
    await page.screenshot({
      path: `.p0/${name}.png`,
      animations: "disabled",
      fullPage: true,
      mask: [page.locator("bdi").filter({ hasText: "@example.test" })],
      maskColor: "#dbe4ef",
    });
  }
}

async function signIn(page: Page, person: Person) {
  await page.getByLabel("邮箱").fill(person.email);
  await page.locator("#password").fill(person.password);
  await page.locator("#password").press("Enter");
}
async function checkCookies(context: BrowserContext, auth: string, sites: string[]) {
  const cookies = await context.cookies();
  const domains = [auth, ...sites].map((url) => new URL(url).hostname);
  for (const cookie of cookies) {
    assert.ok(domains.includes(cookie.domain));
    assert.equal(cookie.secure, true);
    assert.equal(cookie.httpOnly, true);
    assert.equal(cookie.sameSite, "Lax");
    assert.equal(cookie.path, "/");
    assert.ok(!cookie.name.includes(".flow.") && !cookie.name.includes(".request."));
    if (cookie.name === "__Host-seer.site") assert.notEqual(cookie.domain, domains[0]);
    else assert.equal(cookie.domain, domains[0]);
  }
  for (const domain of domains) assert.ok(cookies.some((cookie) => cookie.domain === domain));
  assert.equal(new Set(cookies.map((item) => item.value)).size, cookies.length);
}
async function status(page: Page, url: string, expected: number) {
  assert.equal((await page.goto(url))?.status(), expected);
}

export async function exercise(
  browser: Browser,
  lab: Lab,
  reader: Site,
  admin: Site,
  user: Person,
  operator: Person,
  phase: (name: string) => void,
) {
  const context = await browser.newContext({ viewport: { width: 1468, height: 1056 } });
  context.setDefaultTimeout(7000);
  const page = await context.newPage();
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.name));

  phase("anonymous desktop");
  const response = await page.goto(`${lab.reader}/login?return=/draft`);
  await pageAt(page, lab.origin, "/sign-in");
  assert.ok(response?.headers()["cache-control"]?.includes("no-store"));
  assert.equal(response?.headers()["referrer-policy"], "no-referrer");
  await page.getByRole("heading", { name: /Blog/ }).waitFor();
  await page.locator("#email:enabled").waitFor();
  await layout(page, "login-desktop");
  const brand = page.locator(".auth-brand .seer-brand");
  assert.match(
    await brand.evaluate((el) => getComputedStyle(el, "::before").maskImage),
    /visuals\/flower\.svg/,
  );
  assert.equal(
    (await page.locator(".password-panel [data-slot=input-group]").first().boundingBox())?.height,
    50,
  );
  assert.equal((await button(page, "登录并继续").boundingBox())?.height, 50);
  // The theme control precedes the login method tabs.
  await page.locator(".auth-toolbar button").focus();
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.getAttribute("role")), "tab");
  await page.keyboard.press("ArrowRight");
  await page.keyboard.press("Enter");
  await button(page, "选择通行密钥").waitFor();
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Enter");
  await page.locator("#email:enabled").waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "email");
  phase("malformed identifier keeps the transaction usable");
  await page.locator("#email").fill("a?");
  await page.locator("#password").fill("invalid-input");
  await button(page, "登录并继续").click();
  await page.getByText("请输入有效的邮箱或用户名。").waitFor();
  assert.equal(await button(page, "取消并返回应用").isEnabled(), true);
  assert.equal(await page.locator("#password").inputValue(), "");
  phase("credential rejection");
  await page.getByLabel("邮箱").fill(user.email);
  await page.locator("#password").fill("incorrect");
  await button(page, "显示密码").click();
  assert.equal(await page.locator("#password").getAttribute("type"), "text");
  await button(page, "隐藏密码").click();
  await button(page, "登录并继续").click();
  await page
    .getByRole("alert")
    .getByText(/用户名或密码/)
    .waitFor();
  assert.equal(await page.locator("#password").inputValue(), "");
  assert.ok((await page.getByLabel("邮箱").inputValue()) === user.email);

  phase("A password and consent");
  await signIn(page, user);
  await pageAt(page, lab.origin, "/consent");
  await layout(page, "consent-desktop");
  await button(page, "允许并继续").press("Enter");
  phase("A callback and grant");
  await pageAt(page, lab.reader, "/draft");
  assert.equal(await page.locator("body").innerText(), "authorized");
  assert.ok(reader.results.lastSubject === user.id);
  await checkCookies(context, lab.origin, [lab.reader]);
  phase("ordinary user refused by B");
  await page.goto(`${lab.manager}/login`);
  await pageAt(page, lab.manager, "/denied");
  assert.equal(admin.results.callbacks, 0);
  assert.equal(admin.sessions(), 0);

  phase("local release and silent return");
  await status(page, `${lab.reader}/live`, 200);
  assert.equal(
    await page.evaluate(async () => (await fetch("/logout", { method: "POST" })).status),
    204,
  );
  await status(page, `${lab.reader}/account`, 401);
  await page.goto(`${lab.reader}/login?prompt=none`);
  await pageAt(page, lab.reader, "/account");
  assert.equal(reader.results.callbacks, 2);
  phase("central sign-out, signed back-channel received");
  await page.goto(lab.origin);
  await button(page, "退出登录").click();
  await button(page, "退出当前设备").click();
  await page.waitForURL(`${lab.origin}/sign-in`);
  await page.locator("#email:enabled").waitFor();
  assert.ok(reader.results.deliveries >= 1);
  assert.ok(reader.results.accepted >= 1);
  assert.equal(reader.sessions(), 0);
  await status(page, `${lab.reader}/live`, 401);
  assert.equal(errors.length, 0);
  await context.close();
  console.log(
    "PASS desktop keyboard, errors, A login/draft, B denied, local release, silent SSO and verified logout",
  );

  phase("tablet cancellation and stale history");
  const tablet = await browser.newContext({ viewport: { width: 768, height: 960 } });
  tablet.setDefaultTimeout(7000);
  const cancel = await tablet.newPage();
  await cancel.goto(`${lab.reader}/login`);
  await pageAt(cancel, lab.origin, "/sign-in");
  const abandoned = cancel.url();
  await layout(cancel, "login-tablet");
  await cancel.evaluate(() => {
    document.documentElement.style.fontSize = "200%";
  });
  await layout(cancel, "login-tablet-large-text");
  await button(cancel, "取消并返回应用").press("Enter");
  await pageAt(cancel, lab.reader, "/denied");
  await cancel.goto(abandoned);
  await cancel.getByRole("heading", { name: "登录请求已失效" }).waitFor();
  assert.equal(await cancel.locator("form").count(), 0);
  phase("terminal error state");
  for (const status of [429, 503]) {
    await cancel.goto(`${lab.reader}/login`);
    await pageAt(cancel, lab.origin, "/sign-in");
    await cancel.route(
      `${lab.origin}/api/v1/interaction`,
      (route) =>
        route.fulfill({
          status,
          json: { code: status === 429 ? "rate_limited" : "unavailable" },
        }),
      { times: 1 },
    );
    await signIn(cancel, user);
    await cancel.getByText(status === 429 ? /次数过多/ : /暂时无法/).waitFor();
    assert.equal(await button(cancel, "登录并继续").count(), 0);
    assert.equal(await cancel.locator("#password,#email").count(), 0);
  }
  console.log(
    "PASS simulated throttling and unavailable responses clear inputs and prevent resubmission",
  );
  await tablet.close();
  console.log("PASS 768 px, 200% text, keyboard cancellation and stale request");

  phase("narrow-screen login");
  const mobile = await browser.newContext({
    viewport: { width: 360, height: 760 },
    isMobile: true,
    hasTouch: true,
  });
  mobile.setDefaultTimeout(7000);
  let phone = await mobile.newPage();
  phone.on("pageerror", (error) => errors.push(error.name));
  await phone.goto(`${lab.reader}/login`);
  await pageAt(phone, lab.origin, "/sign-in");
  await layout(phone, "login-mobile");
  await signIn(phone, operator);
  phase("native MFA");
  await pageAt(phone, lab.origin, "/challenge");
  await layout(phone, "challenge-mobile");
  assert.ok(operator.totp);
  const code = operator.totp.generate();
  await phone.locator("#code").fill(code);
  await button(phone, "验证并继续").click();
  await pageAt(phone, lab.origin, "/consent");
  await layout(phone, "consent-mobile");
  await button(phone, "允许并继续").click();
  await pageAt(phone, lab.reader, "/account");
  assert.ok(reader.results.lastSubject === operator.id);
  phase("A/B in parallel and swapped step");
  const otherReader = await mobile.newPage();
  const otherAdmin = await mobile.newPage();
  for (const tab of [otherReader, otherAdmin])
    tab.on("pageerror", (error) => errors.push(error.name));
  await Promise.all([
    otherReader.goto(`${lab.reader}/login?prompt=consent`),
    phone.goto(`${lab.manager}/login`),
  ]);
  await pageAt(otherReader, lab.origin, "/consent");
  await pageAt(phone, lab.origin, "/challenge");
  const swapped = new URL(otherReader.url());
  swapped.pathname = "/challenge";
  await otherAdmin.goto(swapped.href);
  await otherAdmin.getByRole("heading", { name: "登录请求已失效" }).waitFor();
  assert.equal(await otherAdmin.locator("#code").count(), 0);
  await button(otherReader, "拒绝").click();
  await pageAt(otherReader, lab.reader, "/denied");
  await status(otherReader, `${lab.reader}/live`, 200);
  await otherReader.close();
  phase("A to B step-up");
  await phone.locator("#code").fill(code);
  await button(phone, "验证并继续").click();
  await phone
    .getByRole("alert")
    .getByText(/验证码无效/)
    .waitFor();
  assert.equal(admin.sessions(), 0);
  phase("B/B duplicate TOTP");
  await otherAdmin.goto(`${lab.manager}/login`);
  await pageAt(otherAdmin, lab.origin, "/challenge");
  const fresh = operator.totp.generate({ timestamp: Date.now() + 30000 });
  async function attempt(tab: Page) {
    await tab.locator("#code").fill(fresh);
    const response = tab.waitForResponse(
      (r) => new URL(r.url()).pathname === "/api/v1/interaction",
    );
    await button(tab, "验证并继续").click();
    return (await response).status();
  }
  const results = await Promise.all([attempt(phone), attempt(otherAdmin)]);
  assert.deepEqual([...results].sort(), [200, 403]);
  const rejected = results[0] === 403 ? phone : otherAdmin;
  if (rejected === phone) phone = otherAdmin;
  await rejected
    .getByRole("alert")
    .getByText(/验证码无效/)
    .waitFor();
  await button(rejected, "取消并返回应用").click();
  await pageAt(rejected, lab.manager, "/denied");
  await rejected.close();
  console.log("PASS parallel A/B and B/B tabs, swapped context denied and one successful TOTP");
  await pageAt(phone, lab.origin, "/consent");
  await button(phone, "允许并继续").click();
  phase("B online validation and cookie isolation");
  await pageAt(phone, lab.manager, "/account");
  assert.equal(await phone.locator("body").innerText(), "authorized");
  assert.equal(admin.results.callbacks, 1);
  assert.ok(reader.results.lastSession === admin.results.lastSession);
  assert.ok(admin.results.lastSubject === operator.id);
  await checkCookies(mobile, lab.origin, [lab.reader, lab.manager]);
  const count = admin.results.checks;
  await status(phone, `${lab.manager}/account`, 200);
  await status(phone, `${lab.manager}/account`, 200);
  assert.equal(admin.results.checks, count + 2);

  phase("back-channel delivery loss");
  admin.dropNotifications(true);
  await phone.goto(lab.origin);
  await button(phone, "退出登录").click();
  await button(phone, "退出当前设备").click();
  await phone.waitForURL(`${lab.origin}/sign-in`);
  await phone.locator("#email:enabled").waitFor();
  assert.equal(admin.results.dropped, 1);
  assert.equal(admin.sessions(), 1);
  await status(phone, `${lab.manager}/account`, 403);
  assert.equal(admin.sessions(), 0);
  await status(phone, `${lab.reader}/live`, 401);
  assert.equal(errors.length, 0);
  await mobile.close();
  console.log(
    "PASS 360 px, A → B same sid, bound second TOTP, host-only cookies, online B checks and missed logout",
  );
}
