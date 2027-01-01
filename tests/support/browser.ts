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
    if (path === "/sign-in")
      await page.locator("#address:enabled,.login-preference button:enabled").first().waitFor();
    else if (path === "/challenge") await page.locator("#code:enabled").waitFor();
    else await button(page, "允许并继续").waitFor();
  } else assert.equal(url.search, "");
}

async function layout(page: Page, name: string) {
  await page.evaluate(() => document.fonts.ready);
  const landscape = page.locator(".auth-landscape");
  assert.equal(await landscape.count(), 1);
  const metrics = await page.evaluate(async () => {
    const element = document.querySelector(".auth-landscape");
    const middle = document.querySelector(".auth-middle");
    const content = document.querySelector(".auth-content");
    const bounds = document.querySelector(".auth-area")?.getBoundingClientRect();
    if (!element || !middle || !content || !bounds) throw new Error("Expected a complete layout");
    const scene = element.getBoundingClientRect();
    const form = content.getBoundingClientRect();
    const compact = innerWidth <= 800;
    const artwork = compact ? getComputedStyle(middle, "::before") : getComputedStyle(element);
    if (!compact || document.querySelector(".login-entry")) {
      const src = artwork.backgroundImage.match(/url\("([^"]+)"\)/)?.[1];
      const visual = document.documentElement.dataset.visual;
      if (
        !src ||
        !visual ||
        !/^[a-h]$/.test(visual) ||
        new URL(src).origin !== location.origin ||
        new URL(src).pathname !== `/visuals/${visual}${compact ? "-wide" : ""}.svg`
      )
        throw new Error("Missing visual");
      const image = new Image();
      image.src = src;
      await image.decode();
      if (
        image.naturalWidth !== (compact ? 1440 : 734) ||
        image.naturalHeight !== (compact ? 810 : 1056)
      )
        throw new Error("Unexpected artwork dimensions");
      if (artwork.height !== (compact ? "166px" : `${innerHeight - 48}px`))
        throw new Error("Unexpected artwork height");
    } else if (artwork.content !== "none") throw new Error("Unexpected banner after login");
    const offGrid: number[] = [];
    for (const field of content.querySelectorAll(
      '[data-slot="input-group"],.submit-action,.grant-actions,.auth-code,.account-row',
    )) {
      const box = field.getBoundingClientRect();
      if (box.width > 0 && (Math.abs(box.width - form.width) > 1 || Math.abs(box.x - form.x) > 1))
        offGrid.push(box.width, box.x - form.x);
    }
    return {
      offGrid,
      width: innerWidth,
      sceneWidth: scene.width,
      sceneX: scene.x,
      sceneY: scene.y,
      top: bounds.top,
      left: bounds.left,
      areaWidth: bounds.width,
      formWidth: form.width,
      center: form.x + form.width / 2,
      brand: document.fonts.check('500 19px "Google Sans Flex Variable"', "SEER Authority"),
    };
  });
  assert.deepEqual(metrics.offGrid, []);
  assert.ok(metrics.brand);
  assert.ok(Math.abs(metrics.center - metrics.left - metrics.areaWidth / 2) < 1);
  if (metrics.width > 800) {
    assert.equal(metrics.sceneX, 24);
    assert.equal(metrics.sceneY, 24);
    assert.ok(Math.abs(metrics.sceneWidth - (metrics.width - 64) * (622 / 1376)) < 1);
    assert.ok(Math.abs(metrics.left - 40 - metrics.sceneWidth) < 1);
    assert.equal(metrics.formWidth, 410);
  } else {
    assert.equal(metrics.sceneWidth, 0);
    assert.equal(metrics.top, 0);
    const inset = name === "consent-mobile" ? 0 : 36;
    assert.equal(metrics.formWidth, Math.min(446, metrics.width - 36) - inset);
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
  if (await button(page, "使用用户名和密码").isVisible())
    await button(page, "使用用户名和密码").click();
  await page.locator("#email").fill(person.email);
  await page.locator("#password").fill(person.password);
  // The newly mounted submit button enables in an effect. Enter on the
  // password field has no effect while the default submitter is disabled.
  await button(page, "登录").and(page.locator(":enabled")).waitFor();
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
  await page.getByRole("heading", { name: /^登录 .*Blog/ }).waitFor();
  assert.match(await page.locator(".auth-heading").innerText(), /Blog/);
  await layout(page, "login-desktop");
  const brand = page.locator(".auth-toolbar .seer-brand");
  assert.match(
    await brand.evaluate((el) => getComputedStyle(el, "::before").maskImage),
    /visuals\/flower\.svg/,
  );
  assert.equal((await page.locator('[data-slot="input-group"]').boundingBox())?.height, 52);
  assert.equal((await button(page, "发送验证码").boundingBox())?.height, 54);
  await button(page, "使用通行密钥").waitFor();
  await button(page, "帮助").focus();
  // Every method is reachable by keyboard, without opening a system prompt.
  for (const name of ["使用 GitHub 继续", "使用通行密钥"]) {
    await page.keyboard.press("Tab");
    assert.ok(await button(page, name).evaluate((el) => el === document.activeElement));
  }
  await page.keyboard.press("Tab");
  assert.equal(await page.evaluate(() => document.activeElement?.id), "address");
  await page.keyboard.press("Tab");
  assert.ok(await button(page, "发送验证码").evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Tab");
  assert.ok(await button(page, "使用用户名和密码").evaluate((el) => el === document.activeElement));
  await page.keyboard.press("Tab");
  await button(page, "关联已有账号").and(page.locator(":focus")).waitFor();
  await page.keyboard.press("Shift+Tab");
  await page.keyboard.press("Enter");
  await page.locator("#email:enabled:focus").waitFor();
  const readerHost = new URL(lab.reader).host;
  await page.locator(".auth-heading").getByText(readerHost, { exact: true }).waitFor();
  assert.match(await page.locator(".auth-heading").innerText(), /Blog/);
  await button(page, "返回").press("Enter");
  await page.locator("#address:enabled").waitFor();
  await button(page, "使用用户名和密码").and(page.locator(":focus")).waitFor();
  await page.setViewportSize({ width: 1440, height: 900 });
  await button(page, "使用用户名和密码").click();
  await page.locator("#email:enabled:focus").waitFor();
  phase("malformed identifier keeps the transaction usable");
  await page.locator("#email").fill("a?");
  await page.locator("#password").fill("invalid-input");
  await button(page, "登录").click();
  await page.getByText("请输入有效的邮箱或用户名。").waitFor();
  await page.locator("#email:focus").waitFor();
  assert.equal(await page.locator("#email").inputValue(), "a?");
  assert.equal(await button(page, "返回").isEnabled(), true);
  assert.equal(await page.locator("#password").inputValue(), "");
  phase("credential rejection");
  for (const identifier of ["unregistered@example.test", user.email]) {
    await page.locator("#email").fill(identifier);
    await page.locator("#password-error").waitFor({ state: "detached" });
    await page.locator("#password").fill("incorrect");
    await button(page, "显示密码").click();
    assert.equal(await page.locator("#password").getAttribute("type"), "text");
    await button(page, "隐藏密码").click();
    await button(page, "登录").click();
    const alert = page.locator("#password-error").getByRole("alert");
    await alert.getByText("登录失败，请核对账户和密码。", { exact: true }).waitFor();
    await page.locator("#password:enabled:focus").waitFor();
    assert.equal(await alert.innerText(), "登录失败，请核对账户和密码。");
    assert.equal(await page.locator("#password").inputValue(), "");
    assert.ok((await page.locator("#email").inputValue()) === identifier);
  }

  phase("A password and consent");
  await signIn(page, user);
  await pageAt(page, lab.origin, "/consent");
  await layout(page, "consent-desktop");
  const shareProfile = page.getByRole("switch", { name: "名称和头像" });
  assert.equal(await shareProfile.isChecked(), false);
  await shareProfile.check();
  const account = page.getByRole("button", { name: /切换账户/ });
  await account.getByText(user.name, { exact: true }).waitFor();
  await account.click();
  await page.getByRole("heading", { name: "选择账户", level: 1 }).waitFor();
  await page.locator(".auth-heading").getByText(readerHost, { exact: true }).waitFor();
  await button(page, "使用其他账户").waitFor();
  await button(page, "返回授权").click();
  await account.and(page.locator(":focus")).waitFor();
  assert.equal(await shareProfile.isChecked(), true);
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
  await button(page, "退出").click();
  await button(page, "退出当前设备").click();
  await page.waitForURL(`${lab.origin}/sign-in`);
  await button(page, "清除登录偏好").waitFor();
  await button(page, "清除登录偏好").click();
  await page.locator("#address:enabled").waitFor();
  await page.reload();
  await page.locator("#address:enabled").waitFor();
  assert.equal(await button(page, "清除登录偏好").count(), 0);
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
  await cancel.getByText(/回到原应用重新登录/).waitFor();
  assert.equal(await cancel.locator("form").count(), 0);
  for (const [status, code, reason] of [
    [403, "expired_flow", /回到原应用/],
    [429, "rate_limited", /次数过多/],
    [503, "unavailable", /暂时无法/],
  ] as const) {
    phase(`terminal error state ${status}`);
    await cancel.goto(`${lab.reader}/login`);
    await pageAt(cancel, lab.origin, "/sign-in");
    const endpoint = `${lab.origin}/api/v1/interaction`;
    await cancel.route(
      endpoint,
      (route) =>
        route.fulfill({
          status,
          json: { code },
        }),
      { times: 1 },
    );
    const [response] = await Promise.all([cancel.waitForResponse(endpoint), signIn(cancel, user)]);
    assert.equal(response.status(), status);
    await cancel
      .getByRole("heading", { name: status === 403 ? "登录请求已失效" : "未能完成登录" })
      .waitFor();
    await cancel.getByText(reason).waitFor();
    const failure = cancel.getByRole("alert").and(cancel.locator(":focus"));
    await failure.getByText(readerHost, { exact: true }).waitFor();
    assert.match(await failure.innerText(), /原应用重新登录/);
    assert.equal(
      await cancel.getByRole("link", { name: "登录个人中心" }).getAttribute("href"),
      "/sign-in",
    );
    assert.equal(await button(cancel, "登录").count(), 0);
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
  await button(phone, "验证").click();
  await pageAt(phone, lab.origin, "/consent");
  await layout(phone, "consent-mobile");
  await button(phone, "允许并继续").waitFor();
  if (await phone.getByRole("switch", { name: "名称和头像" }).count())
    await phone.getByRole("switch", { name: "名称和头像" }).check();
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
  await button(otherReader, "拒绝本次授权").click();
  await pageAt(otherReader, lab.reader, "/denied");
  await status(otherReader, `${lab.reader}/live`, 200);
  await otherReader.close();
  phase("A to B step-up");
  await phone.locator("#code").fill(code);
  await button(phone, "验证").click();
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
    await button(tab, "验证").click();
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
  await button(phone, "允许并继续").waitFor();
  if (await phone.getByRole("switch", { name: "名称和头像" }).count())
    await phone.getByRole("switch", { name: "名称和头像" }).check();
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
  await button(phone, "打开导航").click();
  await button(phone, "退出").click();
  await button(phone, "退出当前设备").click();
  await phone.waitForURL(`${lab.origin}/sign-in`);
  await phone.locator("#address:enabled,.login-preference button:enabled").first().waitFor();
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
