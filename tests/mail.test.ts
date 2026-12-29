import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dns from "node:dns";
import { Socket } from "node:net";
import { after, mock, type TestContext, test } from "node:test";
import { type Mail, mailerFromEnv } from "@/server/identity/mail";
import { startMailCapture } from "./support/mail-capture";

const origin = "https://authority.test:9443";
const env: NodeJS.ProcessEnv = { NODE_ENV: "production" };
const to = "recipient+one@example.test";
const entropy = () => randomBytes(32).toString("base64url");
const link = (path = "verify-email") => `${origin}/${path}#token=${entropy()}`;

// Block outbound traffic even if an SMTP configuration regression slips through.
const connect = Socket.prototype.connect;
const allowed = new Set<number>();
mock.method(Socket.prototype, "connect", function (this: Socket, ...args: unknown[]) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (options?.host !== "127.0.0.1" || !allowed.has(options.port))
    throw new Error("Unexpected network destination");
  return Reflect.apply(connect, this, args);
});
const lookups = new Set<string>();
function refuseDNS(host: string, ...args: unknown[]) {
  lookups.add(host);
  const done = args.at(-1);
  if (typeof done !== "function") throw new Error("Unexpected DNS interface");
  queueMicrotask(() => done(Object.assign(new Error("Offline"), { code: "ENOTFOUND" })));
}
mock.method(dns.Resolver.prototype, "resolve4", refuseDNS);
mock.method(dns.Resolver.prototype, "resolve6", refuseDNS);
const lookup = dns.lookup;
mock.method(dns, "lookup", (host: string, ...args: unknown[]) =>
  host === "127.0.0.1" ? Reflect.apply(lookup, dns, [host, ...args]) : refuseDNS(host, ...args),
);
after(() => mock.restoreAll());

async function capture(t: TestContext) {
  const inbox = await startMailCapture();
  const port = Number(inbox.env.SEER_TEST_SMTP_PORT);
  allowed.add(port);
  t.after(async () => {
    allowed.delete(port);
    await inbox.close();
  });
  const send = mailerFromEnv({ ...env, ...inbox.env }, origin);
  if (!send) throw new Error("Missing mailer");
  return { inbox, send };
}

test("V07 · unconfigured mail is disabled and partial or unsafe configuration fails closed", () => {
  assert.equal(mailerFromEnv(env, origin), undefined);
  const user = "sender@example.test";
  const pass = entropy();
  const credentials = { FEISHU_SMTP_USER: user, FEISHU_SMTP_PASSWORD: pass };
  for (const bad of [
    { FEISHU_SMTP_USER: user },
    { FEISHU_SMTP_PASSWORD: pass },
    { ...credentials, FEISHU_SMTP_USER: `${user},${to}` },
    { ...credentials, FEISHU_SMTP_PASSWORD: " " },
    { ...credentials, FEISHU_SMTP_PASSWORD: `${pass}\n` },
  ]) {
    assert.throws(() => mailerFromEnv({ ...env, ...bad }, "https://id.example.test"), {
      message: "Invalid SMTP configuration",
    });
  }
  for (const bad of ["invalid", "http://id.example.test", `${origin}/`, `${origin}/path`]) {
    assert.throws(() => mailerFromEnv({ ...env, ...credentials }, bad), {
      message: "Invalid SMTP configuration",
    });
  }
});

test("V07 · the production mailer only looks up Feishu, with DNS blocked locally", async () => {
  const send = mailerFromEnv(
    {
      ...env,
      FEISHU_SMTP_USER: "sender@example.test",
      FEISHU_SMTP_PASSWORD: entropy(),
      SMTP_HOST: "untrusted.example.test",
      SMTP_PORT: "25",
      SMTP_SECURE: "false",
    },
    "https://id.example.test",
  );
  assert.ok(send);
  await assert.rejects(send({ to, kind: "password-changed" }), { message: "Mail delivery failed" });
  assert.ok(lookups.size === 1 && lookups.has("smtp.feishu.cn"));
  lookups.clear();
});

test("V07 · a lab inbox cannot override Feishu or run on an ordinary issuer", async (t) => {
  const { inbox } = await capture(t);
  const lab = { ...env, ...inbox.env };
  assert.throws(
    () => mailerFromEnv({ ...env, FEISHU_SMTP_USER: to, FEISHU_SMTP_PASSWORD: entropy() }, origin),
    /Invalid SMTP configuration/,
  );
  for (const other of [
    "https://id.example.test",
    "https://authority.test.example.test:9443",
    "https://authority.test",
  ]) {
    assert.throws(() => mailerFromEnv(lab, other), /Invalid SMTP configuration/);
  }
  for (const invalid of [
    { FEISHU_SMTP_USER: "sender@example.test", FEISHU_SMTP_PASSWORD: entropy() },
    { SEER_TEST_SMTP_CA: undefined },
    { SEER_TEST_SMTP_CA: inbox.env.SEER_TEST_SMTP_CA.slice(0, 48) },
    { SEER_TEST_SMTP_CA: inbox.env.SEER_TEST_SMTP_CA.repeat(2) },
    { SEER_TEST_SMTP_PASSWORD: undefined },
    { SEER_TEST_SMTP_PORT: undefined },
    { SEER_TEST_SMTP_PORT: "465" },
    { SEER_TEST_SMTP_PORT: "65536" },
    { SEER_TEST_SMTP_PORT: "1025junk" },
  ]) {
    assert.throws(
      () => mailerFromEnv({ ...lab, ...invalid }, origin),
      /Invalid SMTP configuration/,
    );
  }
  assert.equal(inbox.connections, 0);
});

test("V07 · eight authenticated TLS deliveries contain matching Chinese MIME alternatives", async (t) => {
  const { inbox, send } = await capture(t);
  const mails: Mail[] = [
    { to, kind: "verify", url: link() },
    { to, kind: "change", url: link() },
    { to, kind: "github", url: link("account/confirm-github") },
    { to, kind: "reset", url: link("reset-password") },
    { to, kind: "password-changed" },
    { to, kind: "email-changed" },
    { to, kind: "factor-changed" },
    { to, kind: "new-login", device: "Edge · Windows", at: new Date().toISOString() },
  ];
  const subjects = new Set<string>();
  for (const mail of mails) {
    await send(mail);
    const received = await inbox.waitFor(to, mail.kind);
    subjects.add(received.subject);
    if (mail.kind === "new-login") {
      for (const body of [received.text, received.html]) {
        assert.ok(body.includes(mail.device) && body.includes("北京时间"));
        assert.ok(body.includes("设备与会话") && !body.includes("新的浏览器或设备"));
      }
    }
    if (mail.kind === "github") {
      for (const body of [received.text, received.html]) {
        assert.ok(body.includes("5 分钟内用发起关联的浏览器确认"));
        assert.ok(body.includes("检查账户安全设置") && body.includes("请勿打开链接"));
        assert.ok(!body.includes("请忽略这封邮件"));
      }
    }
    assert.ok(received.to === to && received.from === "mailer@authority.test");
    assert.ok(
      received.subject.includes("SEER Authority") && /[\u4e00-\u9fff]/.test(received.subject),
    );
    assert.ok(received.text.includes("本人") && received.html.includes("本人"));
    assert.ok(
      received.html.includes('lang="zh-CN"') &&
        !/<(script|form|iframe|object|link)\b|\bsrcset\s*=|url\s*\(/i.test(received.html),
    );
    // Embedded image data only. No tracking pixels, remote CSS, or extra parts.
    assert.equal(received.html.match(/<img\b/gi)?.length, 2);
    assert.deepEqual(
      [...received.html.matchAll(/\bsrc\s*=\s*([^\s>]+)/gi)].map((match) => match[1]),
      ['"cid:brand@seer"', '"cid:visual@seer"'],
    );
    if ("url" in mail) {
      assert.ok(received.url === mail.url && received.text.includes(mail.url));
      assert.ok(received.html.includes(`href="${mail.url}"`));
      assert.ok(received.text.includes("请勿转发") && received.html.includes("请勿转发"));
    } else {
      assert.ok(!received.url && !/https?:|#token=|href=/i.test(received.text + received.html));
      assert.ok(received.text.includes("安全") && received.html.includes("安全"));
    }
  }
  assert.equal(subjects.size, mails.length);
  assert.equal(inbox.connections, mails.length);
  assert.equal(inbox.pending, 0);
  assert.equal(lookups.size, 0);
});

test("V07 · invalid envelopes and cross-purpose or malformed action links never reach SMTP", async (t) => {
  const { inbox, send } = await capture(t);
  const url = link();
  for (const bad of [
    `${to},other@example.test`,
    `Name <${to}>`,
    `${to}\r\nBcc: other@example.test`,
    "",
    "invalid",
  ])
    await assert.rejects(send({ to: bad, kind: "verify", url }), /Invalid mail/);
  for (const bad of [
    link("reset-password"),
    link("verify-email?x=1"),
    link("foo/../verify-email"),
    url.replace(origin, `${origin}@other.test`),
    url.replace(origin, "https://authority.test:9444"),
    url.replace("https:", "http:"),
    url.replace("#", "?"),
    url.slice(0, -1),
    `${url}a`,
    `${url}\n`,
    `${url}&next=x`,
    `${url.slice(0, -1)}"`,
    `${url.slice(0, -1)}=`,
  ])
    await assert.rejects(send({ to, kind: "verify", url: bad }), /Invalid mail/);
  await assert.rejects(send({ to, kind: "reset", url }), /Invalid mail/);
  await assert.rejects(send({ to, kind: "change", url: link("reset-password") }), /Invalid mail/);
  await assert.rejects(send({ to, kind: "email-changed", url } as Mail), /Invalid mail/);
  await assert.rejects(
    send({ to, kind: "new-login", device: "<img>", at: new Date().toISOString() }),
    /Invalid mail/,
  );
  await assert.rejects(send({ to, kind: "verify" } as Mail), /Invalid mail/);
  assert.equal(inbox.connections, 0);
});

test("V07 · the inbox selects one delivery by address and purpose even when the waiter starts first", async (t) => {
  const { inbox, send } = await capture(t);
  const other = "another@example.test";
  const first = link();
  const second = link();
  const waiter = inbox.waitFor(to, "verify");
  await send({ to: other, kind: "verify", url: link() });
  await send({ to, kind: "change", url: link() });
  await send({ to, kind: "verify", url: first });
  await send({ to, kind: "verify", url: second });
  assert.ok((await waiter).url === first);
  assert.ok((await inbox.waitFor(to, "verify")).url === second);
  await assert.rejects(inbox.waitFor(to, "verify", 30), /Mail capture timed out/);
  assert.equal(inbox.pending, 2);
});

test("V07 · untrusted TLS, bad credentials, SMTP rejection and disconnection are redacted without retry", async (t) => {
  const { inbox, send } = await capture(t);
  const another = await capture(t);
  const message: Mail = { to, kind: "verify", url: link() };
  const failed = (error: unknown) =>
    error instanceof Error &&
    error.message === "Mail delivery failed" &&
    !("cause" in error) &&
    Object.keys(error).length === 0;
  const logs = [
    t.mock.method(console, "error", () => {}),
    t.mock.method(console, "log", () => {}),
    t.mock.method(console, "warn", () => {}),
  ];
  for (const bad of [
    { SEER_TEST_SMTP_CA: another.inbox.env.SEER_TEST_SMTP_CA },
    { SEER_TEST_SMTP_PASSWORD: entropy() },
  ]) {
    const broken = mailerFromEnv({ ...env, ...inbox.env, ...bad }, origin);
    assert.ok(broken);
    await assert.rejects(broken(message), failed);
  }
  for (const mode of ["reject", "disconnect"] as const) {
    inbox.failNext(mode);
    await assert.rejects(send(message), failed);
  }
  assert.equal(inbox.pending, 0);
  assert.equal(inbox.connections, 4);
  assert.ok(logs.every((log) => log.mock.callCount() === 0));
  await send(message);
  assert.ok((await inbox.waitFor(to, "verify")).url === message.url);
  assert.equal(inbox.connections, 5);
});

test("V07 · a silent SMTP peer times out and releases the connection", {
  timeout: 9000,
}, async (t) => {
  const { inbox, send } = await capture(t);
  inbox.failNext("silent");
  const start = Date.now();
  await assert.rejects(send({ to, kind: "factor-changed" }), { message: "Mail delivery failed" });
  const elapsed = Date.now() - start;
  assert.ok(elapsed >= 2500 && elapsed < 7500);
  await t.waitFor(() => assert.equal(inbox.active, 0), { timeout: 800 });
  assert.equal(inbox.pending, 0);
  assert.equal(inbox.connections, 1);
});

test("generic SMTP uses a verified TLS endpoint and refuses partial or mixed providers", () => {
  const env = {
    NODE_ENV: "test" as const,
    SEER_SMTP_HOST: "mail.example.test",
    SEER_SMTP_PORT: "465",
    SEER_SMTP_USER: "sender@example.test",
    SEER_SMTP_PASSWORD: entropy(),
  };
  const issuer = "https://id.example.test";
  assert.ok(mailerFromEnv(env, issuer));
  for (const patch of [
    { SEER_SMTP_PORT: "65536" },
    { SEER_SMTP_HOST: "other.test/path" },
    { SEER_SMTP_USER: "" },
    { SEER_SMTP_PASSWORD: "" },
    { FEISHU_SMTP_USER: "mixed@example.test" },
  ])
    assert.throws(() => mailerFromEnv({ ...env, ...patch }, issuer));
});

test("P19 · OTP mail has a six-digit code in both alternatives, without an activation link", async (t) => {
  const { inbox, send } = await capture(t);
  const code = "047136";
  await send({ to, kind: "verify", code });
  const delivered = await inbox.waitFor(to, "otp");
  assert.ok(delivered.code === code && !delivered.url && delivered.html.includes(code));
  for (const body of [delivered.text, delivered.html]) {
    assert.ok(body.includes("验证码有效期最长为 5 分钟"));
    assert.ok(body.includes("绑定邮箱时，重发不会延长有效期"));
  }
});
