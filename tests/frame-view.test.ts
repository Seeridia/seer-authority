import assert from "node:assert/strict";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { published } from "@/server/access/rules";
import { publishedAccess } from "@/server/db/schema";
import { handleFrame } from "@/server/provider/frame";
import { embeddedPage, type FrameApp, type FrameView } from "@/server/provider/frame-view";
import type { DisplayStep } from "@/server/provider/presentation";
import { registerClient, registerUser, sessionCookie } from "./support/fixtures";
import { memberLab } from "./support/member";
import { inProcess, relyingParty } from "./support/protocol";

const app: FrameApp = {
  callback: "https://blog.example.test:8443/private/callback",
  name: "Blog",
  managed: false,
  privateNetwork: false,
  mail: true,
};
const step: DisplayStep = {
  id: "synthetic-frame-flow",
  stage: "login",
  clientId: "internal-client-id",
  name: app.name,
  host: "blog.example.test:8443",
  iconPixels: null,
  identity: undefined,
  choose: false,
  method: undefined,
  scopes: ["openid", "profile"],
  shared: [],
  expiresAt: 123456789,
};

function render(view: FrameView, overrides: Partial<FrameApp> = {}) {
  return embeddedPage({ ...app, ...overrides }, view).text();
}

// Run just the frame's local event handlers. No browser, host window or network.
function mount(html: string, nodes: Record<string, unknown[]>, timers = {}) {
  const script = html.match(/<script [^>]*>(.*?)<\/script>/s)?.[1];
  assert.ok(script);
  const document = Object.assign(new EventTarget(), {
    getElementById: (id: string) => nodes[`#${id}`]?.[0],
    querySelector: (selector: string) => nodes[selector]?.[0],
    querySelectorAll: (selector: string) => nodes[selector] ?? [],
  });
  const window = Object.assign(new EventTarget(), { scrollTo() {} });
  runInNewContext(script, { document, window, Event, ...timers });
  return document;
}

test("the frame shows the registered app and host, never the callback path or client ID", async () => {
  const html = await render({ step }, { name: "Blog <test>" });
  const header = html.match(/<header>.*?<\/header>/s)?.[0] ?? "";
  assert.match(header, /Blog &lt;test&gt;.*blog\.example\.test:8443/s);
  assert.match(html, /\/api\/v1\/frame\/assets\/flower/);
  assert.doesNotMatch(html, /internal-client-id|private\/callback|postMessage|window\.open/);
  assert.match(html, /登录或注册/);
  assert.match(html, /验证邮箱.*设置用户名/);
  const managed = await render({ step }, { managed: true });
  assert.match(managed, /已验证的邮箱/);
  assert.doesNotMatch(managed, /登录或注册|设置用户名|创建账户/);
  const noMail = await render({ step }, { mail: false });
  assert.doesNotMatch(noMail, /登录或注册|使用邮箱继续|发送验证码|忘记密码/);
});

test("password retry restores only the escaped identifier and describes the empty password field", async () => {
  const html = await render({
    step,
    panel: "password",
    identifier: 'reader"><b>test</b>',
    error: "登录失败。<重试>",
  });
  assert.equal(html.match(/reader&quot;&gt;&lt;b&gt;test&lt;\/b&gt;/g)?.length, 1);
  const field = html.match(/<input [^>]*name="password"[^>]*>/)?.[0] ?? "";
  assert.doesNotMatch(field, /value=/);
  assert.match(field, /aria-invalid="true" aria-describedby="frame-error"/);
  assert.match(html, /id="frame-error" role="alert">登录失败。&lt;重试&gt;/);
  assert.equal(html.match(/role="alert"/g)?.length, 1);

  let focused = false;
  const submit = { disabled: false };
  const alert = { hidden: false };
  const form = Object.assign(new EventTarget(), {
    querySelector: () => submit,
    matches: () => !!secret.value,
  });
  const secret = {
    value: "",
    form,
    focus: () => {
      focused = true;
    },
    removeAttribute() {},
  };
  mount(html, { "#secret": [secret], "input[aria-invalid]": [secret], "#frame-error": [alert] });
  assert.ok(focused && submit.disabled);
  secret.value = "synthetic";
  form.dispatchEvent(new Event("input"));
  assert.ok(alert.hidden && !submit.disabled);
});

test("email verification masks the address and leaves one editable autofill field", async () => {
  const html = await render({
    step,
    panel: "email",
    ticket: "synthetic-ticket",
    address: "reader@example.test",
    resendAt: Date.now() + 60_000,
    error: "请重试。",
  });
  assert.match(html, /r•••@example\.test/);
  assert.doesNotMatch(html, /reader@example\.test/);
  assert.equal(html.match(/name="code"/g)?.length, 1);
  assert.match(html, /autocomplete="one-time-code"[^>]*aria-describedby="frame-error"/);
  assert.match(html, /验证并继续/);
  assert.match(html, /更换邮箱/);
  assert.match(html, /data-resend[^>]*disabled/);
});

test("a wrong email code keeps the original resend deadline until a new ticket is issued", async (t) => {
  const { center, config, inbox, client } = await memberLab(t);
  const frameOrigin = "https://frame.example.test";
  const settings = { ...config, frameOrigin };
  const site = new URL(app.callback).origin;
  const owner = await registerUser(center, "frameowner");
  const blog = await registerClient(center, owner, "reader", site);
  const { book, version } = await published(center.db);
  const binding = book.apps.find((entry) => entry.clientId === blog.id);
  assert.ok(binding);
  binding.origins.push(site);
  await center.db
    .insert(publishedAccess)
    .values({ version: version + 1, actor: owner.id, document: book });
  const rp = await relyingParty(`${config.origin}/api/auth`, blog, inProcess(center.handle));
  const url = `${frameOrigin}/api/v1/frame`;
  const headers = { host: new URL(frameOrigin).host, "sec-fetch-dest": "iframe" };
  const start = await handleFrame(
    center,
    settings,
    new Request(url + (await rp.begin()).url.search, { headers }),
  );
  assert.equal(start.status, 303);
  const flow = new URL(start.headers.get("location") ?? "").searchParams.get("flow");
  assert.ok(flow);
  const post = (fields: Record<string, string>, proof = "") =>
    handleFrame(
      center,
      settings,
      new Request(url, {
        method: "POST",
        headers: {
          ...headers,
          origin: frameOrigin,
          "sec-fetch-site": "same-origin",
          cookie: [sessionCookie(start.headers), proof].join("; "),
        },
        body: new URLSearchParams({ flow, ...fields }),
      }),
    );
  const wait = (html: string) => Number(html.match(/data-resend="(\d+)"/)?.[1]);
  const email = "reader@example.test";
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const handle = center.handle;
  t.mock.method(center, "handle", async (req: Request) => {
    const result = await handle(req);
    // Time spent after issuance, before the frame can render the new ticket.
    if (req.url.endsWith("/email/start") && result.ok) t.mock.timers.tick(456);
    return result;
  });
  const sent = await post({ action: "email", email });
  assert.equal(sent.status, 200);
  const proof = sessionCookie(sent.headers);
  const initial = await sent.text();
  assert.equal(wait(initial), 59_544);
  const ticket = initial.match(/name="ticket" value="([\w-]+)"/)?.[1];
  assert.ok(ticket);
  await center.deliverMail();
  const message = inbox.at(-1);
  assert.ok(message && "code" in message);
  const code = message.code === "000000" ? "999999" : "000000";
  const verify = () => post({ action: "verify", ticket, code }, proof);
  const resend = () => post({ action: "resend", ticket }, proof);
  t.mock.timers.tick(23_000);
  const retry = await (await verify()).text();
  assert.ok(retry.includes("验证未通过"));
  assert.equal(wait(retry), 36_544);
  t.mock.timers.tick(36_543);
  const early = await resend();
  assert.equal(early.headers.has("set-cookie"), false);
  assert.equal(wait(await early.text()), 1);
  t.mock.timers.tick(1);
  assert.equal(wait(await (await verify()).text()), 0);
  const resent = await resend();
  assert.equal(resent.status, 200);
  const html = await resent.text();
  const next = html.match(/name="ticket" value="([\w-]+)"/)?.[1];
  assert.ok(next && next !== ticket);
  assert.equal(wait(html), 59_544);
  assert.ok(html.includes("r•••@example.test"));
  assert.ok(!html.match(/name="code"[^>]*value=/));
  assert.equal((await verify()).status, 403);

  // Other mail requests share the same per-address rate limit.
  t.mock.timers.tick(59_544);
  const device = client();
  for (let i = 0; i < 4; i++)
    assert.equal((await device.post("forgot-password", { email })).status, 202);
  const limited = await post({ action: "resend", ticket: next }, sessionCookie(resent.headers));
  assert.equal(limited.status, 429);
  assert.equal(limited.headers.get("retry-after"), "60");
  assert.equal(limited.headers.has("set-cookie"), false);
});

test("formatted OTP paste waits for confirmation while the remaining cooldown elapses", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const html = await render({
    step,
    panel: "email",
    ticket: "synthetic-ticket",
    address: "reader@example.test",
    resendAt: Date.now() + 36_544,
  });
  const cells = Array.from({ length: 6 }, () => ({ textContent: "" }));
  const code = Object.assign(new EventTarget(), {
    value: "01",
    parentNode: { querySelectorAll: () => cells },
    form: { requestSubmit: () => assert.fail("unexpected automatic submission") },
  });
  const resend = {
    disabled: true,
    textContent: "重新发送验证码",
    dataset: { resend: html.match(/data-resend="(\d+)"/)?.[1] },
  };
  let now = 0;
  let tick: () => void = () => assert.fail("missing timer");
  const delays: number[] = [];
  mount(
    html,
    { ".otp input": [code], "[data-resend]": [resend] },
    {
      Date: { now: () => now },
      setTimeout: (update: () => void, delay: number) => {
        tick = update;
        delays.push(delay);
      },
    },
  );
  const paste = Object.assign(new Event("paste", { cancelable: true }), {
    clipboardData: { getData: () => " １２３ ４５６ " },
  });
  code.dispatchEvent(paste);
  assert.ok(paste.defaultPrevented);
  assert.equal(code.value, "123456");
  assert.equal(cells.map((cell) => cell.textContent).join(""), "123456");
  assert.equal(resend.textContent, "37 秒后可重新发送");
  now = 36_543;
  tick();
  assert.ok(resend.disabled);
  assert.equal(resend.textContent, "1 秒后可重新发送");
  now = 36_544;
  tick();
  assert.equal(resend.disabled, false);
  assert.equal(resend.textContent, "重新发送验证码");
  assert.deepEqual(delays, [544, 1]);
  assert.equal(code.value, "123456");
});

const consentStep: DisplayStep = {
  ...step,
  stage: "consent",
  choose: true,
  identity: { name: "Reader", username: "reader", email: null },
  scopes: ["profile", "groups"],
  shared: ["openid"],
};

test("consent distinguishes previous grants and optional profile sharing from access", async () => {
  const html = await render({ step: consentStep });
  assert.match(html, /已允许共享账户标识/);
  assert.match(html, /不包含成员名单/);
  assert.match(html, /关闭后仍可继续/);
  const toggle = html.match(/<input [^>]*name="shareProfile"[^>]*>/)?.[0];
  assert.ok(toggle);
  assert.doesNotMatch(toggle, /required|checked/);
  assert.match(html, /允许并继续/);
  assert.match(html, /拒绝本次授权/);

  const returning = await render({
    step: { ...consentStep, scopes: [], shared: ["openid", "profile"] },
  });
  assert.match(returning, /已允许共享账户标识、名称和头像/);
  assert.match(returning, /取消登录/);
  assert.match(returning, />继续登录<\/button>/);
  assert.doesNotMatch(returning, /name="shareProfile"|拒绝本次授权/);
});

test("cancel and Escape return to the exact switch trigger, including after account selection", async () => {
  const html = await render({ step: consentStep });
  assert.match(html, /使用其他账户/);
  assert.match(html, /继续切换/);
  assert.equal(html.match(/data-show="switch"/g)?.length, 2);
  assert.match(html, /data-switch-back>取消/);

  let focus = "";
  const choose = { id: "choose", hidden: false };
  const consent = { id: "consent", hidden: true };
  const confirm = { id: "switch", hidden: true };
  const control = (name: string) =>
    Object.assign(new EventTarget(), {
      focus: () => {
        focus = name;
      },
    });
  const back = control("back");
  const open = (section: typeof choose) =>
    Object.assign(control(section.id), { dataset: { show: "switch" }, closest: () => section });
  const other = open(choose);
  const account = open(consent);
  const document = mount(html, {
    section: [choose, consent, confirm],
    "#switch": [confirm],
    "[data-switch-back]": [back],
    "[data-show]": [other, account],
  });
  other.dispatchEvent(new Event("click"));
  assert.equal(focus, "back");
  assert.ok(!confirm.hidden && choose.hidden);
  back.dispatchEvent(new Event("click"));
  assert.equal(focus, "choose");
  assert.ok(confirm.hidden && !choose.hidden);
  choose.hidden = true;
  consent.hidden = false;
  account.dispatchEvent(new Event("click"));
  document.dispatchEvent(Object.assign(new Event("keydown"), { key: "Escape" }));
  assert.equal(focus, "consent");
  assert.ok(confirm.hidden && choose.hidden && !consent.hidden);
});

test("the factor screen defers its OTP input until a supported method is available", async () => {
  const html = await render({ step: { ...step, stage: "totp" } });
  assert.match(html, /双重验证/);
  assert.match(
    html,
    /<input name="code" disabled aria-label="一次性密码"[^>]*autocomplete="one-time-code"/,
  );
  assert.match(html, /正在检查可用的验证方式/);
  assert.doesNotMatch(html, /name="password"|name="shareProfile"/);
  mount(html, {});
});

test("unavailable, expired and unconnected frames do not offer credential entry", async () => {
  for (const panel of ["blocked", "expired", "network", "unavailable"] as const) {
    const html = await render({ panel });
    assert.doesNotMatch(html, /<form|<input|data-reload>/);
  }
  const html = await render({ step, panel: "denied" });
  assert.match(html, /当前账户无法访问此应用/);
  assert.doesNotMatch(html, /internal-client-id|权限组|成员名单/);
});
