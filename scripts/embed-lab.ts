import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { type BrowserContext, chromium, expect, type Locator, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { build } from "esbuild";
import { published } from "@/server/access/rules";
import { catalog } from "@/server/admin/catalog";
import { createAuthority, type Settings } from "@/server/authority";
import { user } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { publishedAccess } from "@/server/db/schema";
import { githubFromEnv } from "@/server/identity/github";
import { handleFrame } from "@/server/provider/frame";
import { frameAsset } from "@/server/provider/frame-assets";
import { describeStep } from "@/server/provider/presentation";
import { blogAssets } from "../adapters/blog/assets";
import { nodeHandler } from "../adapters/blog/node";
import { createBlog } from "../adapters/blog/site";
import {
  deployLabClients,
  type Person,
  registerClient,
  registerUser,
} from "../tests/support/fixtures";
import { installGithubFixture } from "../tests/support/github-fixture.mjs";
import { type Lab, laboratory } from "../tests/support/https";
import { testDatabase } from "../tests/support/postgres";

const onlyFrame = process.argv.includes("--frame-only");
const demo = process.argv.includes("--demo");
const standalone = demo || process.argv.includes("--standalone");
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
let phase = "setup";

async function inspect(page: Page, view: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
  });
  const valid = await page.evaluate(() => {
    const root = document.querySelector("seer-login")?.shadowRoot ?? document.body;
    return (
      document.documentElement.scrollWidth <= innerWidth + 1 &&
      !root.querySelector("iframe,input[type=password]") &&
      !/access_token|id_token|code_verifier|client_secret|acc_[\w-]{16}/.test(
        root.textContent ?? "",
      ) &&
      !/code=|state=|seer-result/.test(location.href) &&
      !document.cookie.includes("__Host-seer.")
    );
  });
  assert.ok(valid, view);
  if (process.env.P0_SCREENSHOTS === "1")
    await page.screenshot({
      path: `.p0/blog-${view}.png`,
      animations: "disabled",
      // Fixed dialogs and a restored editor are meaningful only at the actual reading position.
      fullPage: !["expired", "restored", "switched"].includes(view),
    });
}

async function decide(
  page: Page,
  lab: Lab,
  who: Person | "cancel",
  action: "switch" | "allow" | "deny" = "allow",
) {
  await page.waitForURL(
    (url) => url.origin === lab.origin && ["/sign-in", "/consent"].includes(url.pathname),
  );
  const consent = new URL(page.url()).pathname === "/consent";
  if (who === "cancel") {
    await button(page, consent ? "取消" : "取消并返回应用").click();
    return;
  }
  if (action === "switch" && consent) {
    await page.getByRole("button", { name: /^使用其他账户/ }).click();
  }
  if (!consent || action === "switch") {
    await button(page, "使用用户名和密码").click();
    await page.locator("#email").fill(who.email);
    await page.locator("#password").fill(who.password);
    await button(page, "登录").click();
  }
  await button(page, "允许并继续").waitFor();
  const profile = page.getByRole("switch", { name: "名称和头像" });
  if (action !== "deny" && (await profile.count())) await profile.check();
  await button(page, action === "deny" ? "拒绝本次授权" : "允许并继续").click();
}

async function exercise(
  context: BrowserContext,
  lab: Lab,
  lin: Person,
  chen: Person,
  fresh: Person,
) {
  const page = await context.newPage();
  const failures: string[] = [];
  const observe = (tab: Page) => {
    tab.on("pageerror", (e) => failures.push(e.name));
  };
  observe(page);
  context.on("page", observe);
  async function open(name: string) {
    const [popup] = await Promise.all([context.waitForEvent("page"), button(page, name).click()]);
    return popup;
  }
  // Reject the system prompt in this isolated context. No operating system key
  // store or physical authenticator is involved in this cancellation check.
  await context.addInitScript((origin) => {
    if (location.origin !== origin) return;
    navigator.credentials.get = async () => {
      throw new DOMException("Cancelled", "NotAllowedError");
    };
  }, lab.origin);
  phase = "desktop guest";
  await page.goto(lab.reader);
  await button(page, "更多登录方式").waitFor();
  await inspect(page, "desktop");
  await button(page, "更多登录方式").click();
  await button(page, "使用通行密钥").waitFor();
  await inspect(page, "choices");
  phase = "passkey cancellation";
  let requested = 0;
  context.on("request", (request) => {
    if (request.url() === `${lab.origin}/api/v1/identity/passkey/login-options`) requested++;
  });
  const passkey = await open("使用通行密钥");
  await passkey.getByText("通行密钥操作已取消或未完成，你可以重试。", { exact: true }).waitFor();
  assert.equal(await passkey.evaluate(() => window.opener === null), true);
  await button(passkey, "取消并返回应用").click();
  await button(page, "其他方式").click();
  assert.equal(requested, 1);
  await button(page, "返回").click();
  console.log("PASS Blog · direct passkey prompt once, cancellation and return");
  phase = "popup cancellation";
  const cancelled = await open("使用 SEER 登录");
  await cancelled.waitForURL((url) => url.pathname === "/sign-in");
  phase = "waiting for popup link";
  await button(page, "返回登录窗口").waitFor();
  phase = "cancel click";
  await button(page, "取消本次登录").click();
  await page.getByText("登录已取消", { exact: true }).waitFor();
  if (!cancelled.isClosed()) await cancelled.close();
  phase = "popup sign in";
  const popup = await open("重新登录");
  await decide(popup, lab, lin);
  await button(page, "收藏这篇文章").waitFor();
  await inspect(page, "signed");
  await button(page, "收藏这篇文章").click();
  await button(page, "已收藏，取消收藏").waitFor();
  phase = "submission draft";
  await button(page, "向作者投稿").click();
  await button(page, "填入示例").click();
  const note = page.getByLabel("投稿内容");
  const draft = await note.inputValue();
  assert.ok(draft.length > 10);
  await inspect(page, "note");
  await button(page, "返回文章").click();
  await page.reload();
  await button(page, "继续投稿").click();
  assert.equal(await note.inputValue(), draft);
  await button(page, "提交给作者").click();
  await page.getByText("等待作者审阅").waitFor();
  await inspect(page, "sent");
  await button(page, "返回文章").click();
  await button(page, "查看投稿进度").waitFor();
  console.log(
    "PASS Blog · popup, local cancellation, bookmark, draft restoration and local note receipt",
  );

  phase = "discussion";
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto(`${lab.reader}/discussion`);
  await button(page, "以此账户继续").waitFor();
  await inspect(page, "phone");
  await button(page, "以此账户继续").click();
  const reply = page.getByRole("textbox", { name: "回复夏楠" });
  const firstDraft = "我把两只小鸟往太阳的方向挪了一点，这样手机屏幕两边还有留白。";
  await reply.fill(firstDraft);
  await page.reload();
  await button(page, "以此账户继续").click();
  assert.equal(await reply.inputValue(), firstDraft);
  const send = button(page, "发送回复");
  await send.hover();
  assert.ok(
    await send.evaluate(
      (el) => getComputedStyle(el).backgroundColor !== getComputedStyle(el).color,
    ),
  );
  await inspect(page, "draft");
  phase = "expired browser binding with a draft";
  const timedOut = await open("切换账户，当前为林舟");
  await timedOut.waitForURL((url) => url.origin === lab.origin);
  await context.clearCookies({ name: /^__Host-seer\.login\./ });
  await page.getByText("登录已过期", { exact: true }).waitFor();
  await timedOut.close();
  await button(page, "返回当前账户").click();
  assert.equal(await reply.inputValue(), firstDraft);
  phase = "declined switch with a draft";
  const declined = await open("切换账户，当前为林舟");
  await decide(declined, lab, "cancel");
  await button(page, "返回当前账户").click();
  assert.equal(await reply.inputValue(), firstDraft);
  phase = "blocked account switch and current-page cancellation";
  await page.evaluate(() => {
    window.open = () => null;
  });
  await button(page, "切换账户，当前为林舟").click();
  await button(page, "在当前页继续").click();
  await decide(page, lab, "cancel");
  await button(page, "返回当前账户").click();
  assert.equal(await reply.inputValue(), firstDraft);
  phase = "account switch";
  const stale = await context.newPage();
  await stale.goto(`${lab.reader}/discussion`);
  await button(stale, "以此账户继续").click();
  const staleReply = stale.getByRole("textbox", { name: "回复夏楠" });
  const oldText = "旧账户的草稿不能由新账户发送。";
  await staleReply.fill(oldText);
  const picker = await open("切换账户，当前为林舟");
  await decide(picker, lab, chen, "switch");
  await button(page, "切换账户，当前为陈曦").waitFor();
  phase = "stale tab must not post as new account";
  await button(stale, "发送回复").click();
  await stale.getByText("登录已过期", { exact: true }).waitFor();
  await button(stale, "返回当前账户").click();
  assert.equal(await staleReply.inputValue(), "");
  assert.equal(await stale.getByText(oldText, { exact: true }).count(), 0);
  assert.equal(await reply.inputValue(), "");
  await button(page, "填入示例").click();
  await button(page, "发送回复").click();
  await page.getByText("回复已显示在这条讨论下。").waitFor();
  await inspect(page, "post");
  phase = "account switch back";
  const back = await open("切换账户，当前为陈曦");
  await decide(back, lab, lin, "switch");
  await button(page, "切换账户，当前为林舟").waitFor();
  assert.equal(await reply.inputValue(), firstDraft);
  await stale.reload();
  await button(stale, "以此账户继续").click();
  assert.equal(await staleReply.inputValue(), oldText);
  await stale.close();
  await button(page, "发送回复").click();
  await page.getByText("回复已显示在这条讨论下。").waitFor();
  await page.getByText(firstDraft, { exact: true }).waitFor();
  await inspect(page, "both");
  await button(page, "退出此网站").click();
  await button(page, "更多登录方式").waitFor();
  console.log(
    "PASS Blog · narrow discussion, two real accounts, isolated drafts, replies and site-only logout",
  );

  phase = "blocked popup";
  await page.goto(`${lab.reader}/button`);
  await button(page, "使用 SEER 登录").waitFor();
  await inspect(page, "button");
  await page.setViewportSize({ width: 320, height: 720 });
  await page.evaluate(() => {
    window.open = () => null;
  });
  await button(page, "使用 SEER 登录").click();
  await button(page, "在当前页继续").waitFor();
  await inspect(page, "blocked");
  await button(page, "继续浏览").click();
  await button(page, "使用 SEER 登录").click();
  // Force a fresh consent so that refusal can be exercised after the local logout.
  await context.clearCookies({ domain: "authority.test" });
  await button(page, "在当前页继续").click();
  phase = "current page denial";
  await decide(page, lab, fresh, "deny");
  await page.getByText("登录已取消", { exact: true }).waitFor();
  assert.equal(page.url(), `${lab.reader}/button`);
  await page.evaluate(() => {
    window.open = () => null;
  });
  await button(page, "重新登录").click();
  await button(page, "在当前页继续").click();
  phase = "current page sign in";
  await decide(page, lab, fresh);
  await button(page, "切换账户").waitFor();
  assert.equal(page.url(), `${lab.reader}/button`);
  await inspect(page, "success");
  await page.setViewportSize({ width: 390, height: 844 });
  {
    phase = "GitHub username-only registration";
    await context.clearCookies();
    await page.goto(`${lab.reader}/discussion`);
    const github = await open("使用 GitHub 继续");
    await github.waitForURL((url) => url.origin === lab.origin && url.pathname === "/consent");
    phase = "GitHub consent";
    await github.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).waitFor();
    if (await github.getByRole("switch", { name: "名称和头像" }).count())
      await github.getByRole("switch", { name: "名称和头像" }).check();
    await button(github, "允许并继续").click();
    phase = "GitHub return to article";
    await page.getByRole("button", { name: /切换账户，当前为user_[a-f0-9]{16}/ }).waitFor();
    assert.ok(!(await page.content()).includes("github.seer.invalid"));
    await inspect(page, "github");
    await reply.fill("首次使用 GitHub 登录，无需填写邮箱。");
    await button(page, "发送回复").click();
    await page.getByText("回复已显示在这条讨论下。").waitFor();
    console.log("PASS Blog · GitHub fixture, username-only first sign-in, consent and reply");
    phase = "no session storage";
    await button(page, "继续回复").click();
    await page.evaluate(() => {
      window.open = () => null;
      Object.defineProperty(window, "sessionStorage", {
        get() {
          throw new DOMException("Storage denied", "SecurityError");
        },
      });
    });
    await reply.fill("仅在当前标签页保留。");
    await page.getByRole("button", { name: /切换账户，当前为user_[a-f0-9]{16}/ }).click();
    assert.ok(await button(page, "在当前页继续").isDisabled());
    await button(page, "继续浏览").click();
    assert.equal(await reply.inputValue(), "仅在当前标签页保留。");
    console.log(
      "PASS Blog · unavailable storage preserves editing and prevents destructive navigation",
    );
  }
  assert.deepEqual(failures, []);
  console.log("PASS Blog · single button, blocked popup, denial and same-page recovery");
}

async function githubFixture(context: BrowserContext, lab: Lab) {
  // Both modes intercept the provider hop and the token exchange locally.
  await context.route("https://github.com/login/oauth/authorize**", (route) => {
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
    callback.searchParams.set("code", `8517.${challenge}`);
    return route.fulfill({ status: 302, headers: { location: callback.href } });
  });
}

async function demonstrate(context: BrowserContext, lab: Lab, lin: Person, chen: Person) {
  let next = lin;
  context.on("page", (page) => {
    page.on("framenavigated", async (frame) => {
      if (frame !== page.mainFrame()) {
        if (new URL(frame.url()).origin === lab.manager) {
          try {
            const form = frame.locator("input[type=password]");
            await form.waitFor({ state: "visible", timeout: 30000 });
            await frame.getByLabel("邮箱或用户名").fill(next.email);
            await form.fill(next.password);
            next = next === lin ? chen : lin;
          } catch {
            /* The user chose a different way to sign in. */
          }
        }
        return;
      }
      const url = new URL(frame.url());
      if (url.origin !== lab.origin || url.pathname !== "/sign-in") return;
      try {
        await page.locator("#email").fill(next.email);
        await page.locator("#password").fill(next.password);
        next = next === lin ? chen : lin;
      } catch {
        /* A passkey, provider hop or closed window can replace the password form. */
      }
    });
  });
  const page = await context.newPage();
  await page.goto(lab.reader);
  console.log("Blog 文章", lab.reader, "· 讨论 /discussion · 单按钮 /button");
  console.log("仅本地。表单轮流预填两个临时账户，仍需手动登录和授权。关闭浏览器或按 Ctrl+C 退出。");
  await new Promise<void>((done) => {
    context.once("close", () => done());
    process.once("SIGINT", () => done());
    process.once("SIGTERM", () => done());
  });
}

// Only the isolated lab process installs this transport. If its loopback checks
// ever change, the fallback rejects every fetch instead of contacting GitHub.
function localGithub(origin: string, credentials: Record<string, string>) {
  Object.assign(process.env, credentials, { HOSTNAME: "127.0.0.1", BETTER_AUTH_URL: origin });
  globalThis.fetch = async () => {
    throw new Error("Unexpected lab fetch");
  };
  installGithubFixture();
  return githubFromEnv(process.env, origin);
}

// Render just the center's actual interaction components for a targeted run.
// The standalone mode uses the complete Next pages, including middleware and layout.
async function localCenter(authority: ReturnType<typeof createAuthority>, settings: Settings) {
  const bundle = await build({
    stdin: {
      resolveDir: process.cwd(),
      loader: "tsx",
      contents: `import {createRoot} from "react-dom/client"
      import {AuthForm} from "./src/components/auth-form"
      const data=JSON.parse(document.getElementById("data").textContent)
      createRoot(document.getElementById("root")).render(
        <AuthForm step={data.step} connections={[{id:'github',label:'GitHub'}]}/>)`,
    },
    bundle: true,
    outfile: "interaction.js",
    write: false,
    minify: true,
    platform: "browser",
    target: "es2022",
    jsx: "automatic",
    define: { "process.env.NODE_ENV": '"production"', "process.env": "{}" },
  });
  const script = bundle.outputFiles.find((file) => file.path.endsWith(".js"))?.text;
  const style = bundle.outputFiles.find((file) => file.path.endsWith(".css"))?.text;
  if (!script) throw new Error("Missing auth components");
  return async (req: Request) => {
    const { pathname, searchParams } = new URL(req.url);
    if (pathname === "/interaction.css" && style)
      return new Response(style, { headers: { "content-type": "text/css" } });
    if (pathname === "/interaction.js")
      return new Response(script, { headers: { "content-type": "text/javascript" } });
    if (!["/sign-in", "/consent"].includes(pathname)) return authority.handle(req);
    const data = {
      step: await describeStep(authority, settings, req.headers, searchParams.get("flow") ?? ""),
    };
    if (!data.step) return new Response(null, { status: 400 });
    const json = JSON.stringify(data).replaceAll("<", "\\u003c");
    return new Response(
      `<!doctype html><meta charset=utf-8><link rel="stylesheet" href="/interaction.css"><div id="root"></div><script type="application/json" id="data">${json}</script><script src="/interaction.js"></script>`,
      {
        headers: {
          "content-type": "text/html",
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
          "content-security-policy": "default-src 'self'; frame-ancestors 'none'",
        },
      },
    );
  };
}

async function exerciseFrame(
  context: BrowserContext,
  lab: Lab,
  person: Person,
  other: Person,
  third: Person,
) {
  const page = await context.newPage();
  const calls: string[] = [];
  page.on("request", (req) => {
    if (req.method() === "POST" && new URL(req.url()).origin === lab.reader) {
      const body = req.postData() ?? "";
      if (
        [person, other, third].some(
          ({ password, email }) =>
            body.includes(password) ||
            body.includes(email) ||
            body.includes(encodeURIComponent(email)),
        )
      )
        calls.push("credential");
      if (body.includes('"action":"reply"')) calls.push("comment");
    }
  });
  const frame = page.frameLocator("iframe");
  const password = frame.getByRole("button", { name: "使用密码", exact: true });
  async function checkFrame() {
    await expect(page.locator("iframe")).toHaveCount(1);
    assert.equal(
      await page.locator("iframe").getAttribute("allow"),
      `publickey-credentials-get ${lab.manager}; publickey-credentials-create 'none'`,
    );
    // The frame navigates independently. Check the actual document and its
    // icons before clicking controls whose positions depend on image layout.
    const valid = await frame.locator("body").evaluate(async (_, origin) => {
      if (document.readyState === "loading")
        await new Promise<void>((done) =>
          document.addEventListener("DOMContentLoaded", () => done(), { once: true }),
        );
      const icons = Array.from(document.images);
      await Promise.all(icons.map((img) => img.decode()));
      return (
        location.origin === origin &&
        location.pathname === "/api/v1/frame" &&
        document.documentElement.scrollWidth <= innerWidth &&
        icons.length > 0 &&
        icons.every((img) => img.complete && img.naturalWidth > 0 && img.naturalHeight > 0)
      );
    }, lab.manager);
    assert.ok(valid, phase);
  }
  async function clickFrameButton(control: Locator) {
    // Chromium can still route the first pointer event to the host iframe.
    // Confirm the child receives the pointer before sending a single click.
    await expect
      .poll(async () => {
        await control.hover();
        return control.evaluate((node) => node.matches(":hover"));
      })
      .toBe(true);
    await control.click();
  }
  async function approve() {
    const allow = frame.getByRole("button", { name: /^(允许并继续|继续登录)$/ });
    await allow.waitFor();
    await checkFrame();
    const profile = frame.getByRole("switch", { name: "名称和头像" });
    if (await profile.count()) await profile.check();
    await clickFrameButton(allow);
  }
  async function switchAccount(trigger = button(page, "切换账户")) {
    await trigger.click();
    const otherAccount = frame.getByRole("button", { name: "使用其他账户" });
    await otherAccount.waitFor();
    await checkFrame();
    await otherAccount.press("Enter");
    await clickFrameButton(frame.getByRole("button", { name: "继续切换" }));
    await password.waitFor();
    await checkFrame();
  }
  async function signInAs(account: Person) {
    await clickFrameButton(password);
    await frame.getByLabel("邮箱或用户名").fill(account.email);
    await frame.locator("input[name=password]").fill(account.password);
    await clickFrameButton(frame.getByRole("button", { name: "登录", exact: true }));
  }
  async function reuseAccount() {
    const current = frame.locator("#choose").getByRole("button", { name: /继续$/ });
    await current.waitFor();
    await checkFrame();
    await current.press("Enter");
    await approve();
  }
  async function beforeConfirmation(complete: () => Promise<void>, check: () => Promise<void>) {
    const gate = Promise.withResolvers<void>();
    await page.route(
      `${lab.reader}/embed/session`,
      async (route) => {
        await gate.promise;
        await route.continue();
      },
      { times: 1 },
    );
    try {
      await Promise.all([page.waitForRequest(`${lab.reader}/embed/session`), complete()]);
      await check();
    } finally {
      gate.resolve();
    }
  }
  const sign = page.locator("#discussion").getByRole("button", { name: "使用 SEER 登录" });
  const draft = page.getByLabel("你的评论");
  const publish = button(page, "发表评论");
  const retry = button(page, "重新登录");
  async function hiddenDraft() {
    assert.equal(await draft.inputValue(), "");
    assert.equal(await publish.count(), 0);
    assert.equal(await page.getByText("发表评论", { exact: true }).count(), 0);
    assert.ok(
      await page.evaluate(
        () => !Object.keys(sessionStorage).some((key) => key.startsWith("blog.spring.comment.")),
      ),
    );
  }
  async function expireWhilePosting(comment: string) {
    await draft.fill(comment);
    await publish.scrollIntoViewIfNeeded();
    const position = await page.evaluate(() => scrollY);
    // Expire just the Blog binding. The issuer keeps its partitioned session.
    await context.clearCookies({ name: "__Host-seer.site", domain: new URL(lab.reader).hostname });
    const [response] = await Promise.all([
      page.waitForResponse(
        (r) =>
          r.url() === `${lab.reader}/blog/article` &&
          !!r.request().postData()?.includes('"action":"reply"'),
      ),
      publish.click(),
    ]);
    assert.equal(response.status(), 401);
    await retry.waitFor();
    await hiddenDraft();
    return position;
  }
  const text = "试试两个旋转中心。";
  const count = context.pages().length;
  phase = "same-page desktop";
  await page.goto(lab.reader);
  await inspect(page, "article");
  await draft.fill(text);
  await sign.click();
  await password.waitFor();
  await checkFrame();
  assert.equal(
    await page
      .locator("iframe")
      .evaluate((node) => (node as HTMLIFrameElement).contentDocument === null),
    true,
  );
  if (process.env.P0_SCREENSHOTS === "1")
    await page.screenshot({ path: ".p0/blog-inline.png", animations: "disabled" });
  phase = "same-page keyboard help";
  const help = frame.getByRole("button", { name: "只用过第三方登录？" });
  await help.press("Enter");
  await frame.getByText("请为原账户添加登录方式，避免重复注册。").waitFor();
  phase = "same-page cancel";
  await clickFrameButton(frame.getByRole("button", { name: "保留草稿并关闭" }));
  await page.locator("iframe").waitFor({ state: "detached" });
  assert.equal(await draft.inputValue(), text);
  assert.ok(await sign.evaluate((node) => document.activeElement === node));
  await page.getByText("本次登录未完成，你可以继续浏览。").waitFor();
  phase = "same-page narrow";
  await page.setViewportSize({ width: 360, height: 700 });
  await sign.scrollIntoViewIfNeeded();
  const scroll = await page.evaluate(() => scrollY);
  await sign.click();
  await password.waitFor();
  await checkFrame();
  await clickFrameButton(password);
  phase = "same-page password form";
  await frame.getByLabel("邮箱或用户名").waitFor();
  await checkFrame();
  await frame.getByLabel("邮箱或用户名").fill(person.email);
  await frame.locator("input[name=password]").fill(person.password);
  phase = "same-page OTP challenge";
  assert.ok(person.totp);
  const methods = page.waitForResponse(
    (r) =>
      r.url() === `${lab.manager}/api/v1/frame` &&
      r.request().resourceType() === "fetch" &&
      new URLSearchParams(r.request().postData() ?? "").get("action") === "factor-methods",
  );
  await clickFrameButton(frame.getByRole("button", { name: "登录", exact: true }));
  const available = await methods;
  assert.equal(available.status(), 200);
  assert.deepEqual((await available.json()).methods, ["OTP"]);
  const code = frame.getByLabel("一次性密码");
  await code.waitFor();
  await checkFrame();
  assert.equal(await frame.getByRole("button", { name: /^改用/ }).count(), 0);
  assert.equal(await code.getAttribute("autocomplete"), "one-time-code");
  assert.equal(await draft.inputValue(), text);
  const challenge = page.waitForRequest(
    (req) => req.url() === `${lab.manager}/api/v1/frame` && req.method() === "POST",
  );
  await code.fill(person.totp.generate());
  await clickFrameButton(frame.getByRole("button", { name: "验证", exact: true }));
  const factor = new URLSearchParams((await challenge).postData() ?? "");
  assert.equal(factor.get("action"), "totp");
  assert.ok(factor.has("code") && !factor.has("securityKey"));
  phase = "same-page consent";
  await approve();
  console.log("PASS Blog · narrow OTP challenge inside the partitioned frame");
  phase = "same-page callback";
  await button(page, "发表评论").waitFor();
  assert.equal(page.url(), `${lab.reader}/`);
  assert.equal(context.pages().length, count);
  assert.equal(await draft.inputValue(), text);
  assert.ok(Math.abs((await page.evaluate(() => scrollY)) - scroll) <= 2);
  assert.deepEqual(calls, []);
  await button(page, "发表评论").click();
  await page.getByText("评论已发表").waitFor();
  assert.deepEqual(calls, ["comment"]);
  phase = "same-page account switch";
  await button(page, "回到文章").click();
  await draft.fill("私人草稿");
  await switchAccount();
  assert.equal(await draft.inputValue(), "");
  await button(page, "取消本次登录").click();
  assert.equal(await draft.inputValue(), "私人草稿");
  phase = "session recheck after switch";
  await switchAccount();
  await signInAs(other);
  await page.route("**/embed/session", (route) => route.abort(), { times: 1 });
  await approve();
  await page.getByText("无法确认本站登录状态").waitFor();
  await hiddenDraft();
  await button(page, "重新检查登录状态").click();
  await page.getByText(`@${other.name}`, { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), "");
  assert.deepEqual(calls, ["comment"]);
  await draft.fill("退出时清除这条草稿。");
  await button(page, "退出此网站").click();
  await sign.waitFor();
  await hiddenDraft();
  await sign.click();
  await reuseAccount();
  await page.getByText(`@${other.name}`, { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), "");
  console.log(
    "PASS Blog · cross-site iframe, exact callbacks, cancellation, focus, scroll, anonymous and private drafts",
  );
  phase = "same-page expired comment";
  const interrupted = "把花瓣绕两个中心旋转，再比较留白。";
  const position = await expireWhilePosting(interrupted);
  await inspect(page, "expired");
  await button(page, "返回文章").click();
  await sign.waitFor();
  await hiddenDraft();
  assert.ok(Math.abs((await page.evaluate(() => scrollY)) - position) <= 2);
  await sign.click();
  await frame.getByRole("button", { name: "使用其他账户" }).waitFor();
  await button(page, "取消本次登录").click();
  await page.locator("iframe").waitFor({ state: "detached" });
  await hiddenDraft();
  await expect(sign).toBeFocused();
  phase = "same-page restore only after Blog confirmation";
  await sign.click();
  await beforeConfirmation(reuseAccount, hiddenDraft);
  await expect(publish).toBeEnabled();
  await expect(draft).toBeFocused();
  assert.equal(await draft.inputValue(), interrupted);
  assert.equal(await page.locator(".comment").getByText(interrupted).count(), 0);
  assert.deepEqual(calls, ["comment", "comment"]);
  assert.ok(Math.abs((await page.evaluate(() => scrollY)) - position) <= 2);
  await inspect(page, "restored");
  await publish.click();
  await page.getByText("评论已发表").waitFor();
  await expect(page.locator(".comment").getByText(interrupted)).toHaveCount(1);
  assert.deepEqual(calls, ["comment", "comment", "comment"]);

  phase = "same-page account change after expiry";
  await button(page, "回到文章").click();
  await expireWhilePosting("换号后不能恢复的草稿。");
  await switchAccount(retry);
  await signInAs(third);
  await approve();
  await page.getByText(`@${third.name}`, { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), "");
  await expect(publish).toBeDisabled();
  await inspect(page, "switched");
  phase = "same-page cancelled confirmation after session change";
  await draft.fill("切换完成后不能再显示这条草稿。");
  await switchAccount();
  await signInAs(other);
  await beforeConfirmation(approve, async () => {
    await button(page, "取消本次登录").click();
    await page.getByText("无法确认本站登录状态").waitFor();
    await hiddenDraft();
  });
  await button(page, "重新检查登录状态").click();
  await page.getByText(`@${other.name}`, { exact: true }).waitFor();
  assert.equal(await draft.inputValue(), "");
  assert.deepEqual(calls, ["comment", "comment", "comment", "comment"]);
  assert.equal(context.pages().length, count);
  assert.equal(page.url(), `${lab.reader}/`);
  await button(page, "退出此网站").click();
  await sign.waitFor();
  console.log(
    "PASS Blog · expired draft recovery, explicit publication, switch and logout isolation",
  );
  await page.close();
}

async function main() {
  const db = await testDatabase();
  try {
    await migrateDatabase(db.pool);
    const lab = await laboratory();
    try {
      const secret = randomBytes(32).toString("hex");
      const credentials = {
        GITHUB_CLIENT_ID: "loopback-fixture",
        GITHUB_CLIENT_SECRET: randomBytes(24).toString("hex"),
      };
      const settings = {
        frameOrigin: lab.manager,
        github: standalone ? undefined : localGithub(lab.origin, credentials),
        origin: lab.origin,
        serviceOrigin: lab.serviceOrigin,
        secret,
        catalog: catalog(JSON.stringify({ blog: [`${lab.reader}/callback`] })),
      };
      const authority = createAuthority(db.pool, settings);
      const lin = await registerUser(authority, "lin.zhou"),
        chen = await registerUser(authority, "chen.xi");
      for (const [person, name] of [
        [lin, "林舟"],
        [chen, "陈曦"],
      ] as const)
        await authority.db
          .update(user)
          .set({ name, username: person.name, displayUsername: person.name })
          .where(eq(user.id, person.id));
      const reader = await registerClient(authority, lin, "reader", lab.reader);
      assert.equal(reader.scope, "openid profile email");
      const bindings = await deployLabClients(authority, { blog: reader });
      phase = "local authority";
      if (standalone) {
        if (!existsSync(".next/standalone/server.js")) throw new Error("Missing standalone");
        await lab.start(db.url, secret, {
          ...bindings,
          SEER_FRAME_ORIGIN: lab.manager,
          ...credentials,
        });
      } else {
        lab.handlers.set(
          lab.origin,
          nodeHandler(
            lab.origin,
            onlyFrame ? authority.handle : await localCenter(authority, settings),
          ),
        );
        lab.handlers.set(lab.serviceOrigin, nodeHandler(lab.serviceOrigin, authority.handle));
      }
      phase = "site";
      const options = {
        origin: lab.reader,
        issuer: lab.issuer,
        clientId: reader.id,
        clientSecret: reader.secret,
        serviceOrigin: lab.serviceOrigin,
        serviceKey: reader.service,
        transport: lab.transport,
      };
      const blog = await createBlog(options);
      const assets = await blogAssets();
      lab.handlers.set(
        lab.reader,
        nodeHandler(lab.reader, async (req) => (await blog(req)) ?? assets(req)),
      );
      phase = "browser";
      const browser = await chromium.launch({
        args: lab.args,
        headless: !demo,
        handleSIGINT: !demo,
        handleSIGTERM: !demo,
        channel:
          !existsSync(chromium.executablePath()) && existsSync("/Applications/Google Chrome.app")
            ? "chrome"
            : undefined,
      });
      try {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 980 },
          reducedMotion: "reduce",
        });
        await context.route("**/*", (route) => {
          const destination = new URL(route.request().url());
          return [lab.origin, lab.reader, lab.manager].includes(destination.origin)
            ? route.continue()
            : route.abort();
        });
        await githubFixture(context, lab);
        if (!demo && !onlyFrame) {
          await exercise(context, lab, lin, chen, await registerUser(authority, "blog.new"));
          for (const tab of context.pages()) await tab.close();
          await context.clearCookies();
        }
        phase = "registered frame";
        await authority.db.insert(publishedAccess).values({
          version: (await published(authority.db)).version + 1,
          actor: lin.id,
          document: {
            rules: [],
            sets: [],
            apps: [
              {
                minutes: 60,
                clientId: reader.id,
                privateNetwork: false,
                mfa: false,
                fallback: true,
                order: [],
                origins: [lab.reader],
              },
            ],
          },
        });
        if (standalone) {
          const gateway = lab.handlers.get(lab.origin);
          assert.ok(gateway);
          lab.handlers.set(lab.manager, gateway);
        } else
          lab.handlers.set(
            lab.manager,
            nodeHandler(lab.manager, (req) => {
              const name = new URL(req.url).pathname.match(
                /^\/api\/v1\/frame\/assets\/([a-z]+)$/,
              )?.[1];
              return name ? frameAsset(name) : handleFrame(authority, settings, req);
            }),
          );
        const embedded = await createBlog({ ...options, frameOrigin: lab.manager });
        const frameAssets = await blogAssets(lab.manager);
        lab.handlers.set(
          lab.reader,
          nodeHandler(lab.reader, async (req) => (await embedded(req)) ?? frameAssets(req)),
        );
        if (demo) await demonstrate(context, lab, lin, chen);
        else {
          const member = await registerUser(authority, "blog.mfa", { totp: true });
          await exerciseFrame(context, lab, member, chen, lin);
        }
      } finally {
        await browser.close();
      }
    } finally {
      await lab.close();
    }
  } finally {
    await db.close();
  }
}

main().catch((error) => {
  console.error("Blog lab failed", phase, error.name);
  const location = error.stack?.match(/embed-lab\.ts:\d+:\d+/);
  if (location) console.error(location[0]);
  process.exitCode = 1;
});
