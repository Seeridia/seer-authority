import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { type TestContext, test } from "node:test";
import { eq } from "drizzle-orm";
import { published } from "@/server/access/rules";
import { catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { passkey, twoFactor, verification } from "@/server/db/auth-schema";
import { authorityAdmin, publishedAccess } from "@/server/db/schema";
import { securityKey } from "@/server/db/verification-schema";
import { privateHeaders } from "@/server/identity/private-session";
import { handleFrame } from "@/server/provider/frame";
import { digest } from "@/server/provider/request";
import { deployLabClients, registerClient, registerUser } from "./support/fixtures";
import { memberLab, memberOrigin as origin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";
import { hardwareKey } from "./support/security-key";

const identity = "/api/v1/identity/";
async function setup(t: TestContext) {
  const lab = await memberLab(t);
  const config = {
    ...lab.config,
    privateIngressKey: password(),
    frameOrigin: "https://frame.test",
  };
  const server = createAuthority(lab.pool, config);
  const member = await registerUser(server, "keyowner", {
    totp: true,
    group: "community-managers",
  });
  const device = lab.client(server);
  const cookies = (await privateHeaders(server.auth, member.id)).get("cookie") ?? "";
  for (const c of cookies.split("; ")) {
    const i = c.indexOf("=");
    device.jar.set(c.slice(0, i), c.slice(i + 1));
  }
  const key = hardwareKey(origin);
  assert.ok(member.totp);
  const code = member.totp.generate();
  const registration = await device.post("factor/register-options", {
    name: "USB",
    password: member.password,
    code,
  });
  assert.equal(registration.status, 200);
  const options = await registration.json();
  assert.equal(options.options.rp.id, "member.test");
  assert.equal(options.options.authenticatorSelection.authenticatorAttachment, "cross-platform");
  const response = key.register(options);
  assert.equal((await device.post("factor/register", response)).status, 200);
  assert.equal((await device.post("factor/register", response)).status, 403);
  assert.equal((await server.db.select().from(passkey)).length, 0);
  const credentials = { identifier: member.email, password: member.password };
  const begin = async () => {
    const browser = lab.client(server);
    const challenge = await browser.post("sign-in", credentials);
    assert.equal(challenge.status, 202);
    const ticket = new URL((await challenge.json()).location, origin).searchParams.get("ticket");
    assert.ok(ticket);
    return { browser, ticket };
  };
  return { lab, server, config, member, device, key, begin, credentials, code };
}

test("security key · preference requires the previous factor, exact input, fresh signature and an available fallback", async (t) => {
  const { member, device, key, server, code } = await setup(t);
  const status = async () => (await device.post("factor/status")).json();
  const before = await status();
  assert.deepEqual(before.methods, ["OTP", "SecurityKey"]);
  assert.equal(before.preference, "Default");
  assert.equal(before.securityKeys[0].name, "USB");
  assert.deepEqual(Object.keys(before.securityKeys[0]).sort(), ["createdAt", "id", "name"]);
  const path = "factor/preference";
  const body = { preference: "SecurityKey", password: member.password };
  const options = async (action = path, data: object = body) => {
    const response = await device.post("factor/options", { path: identity + action, body: data });
    assert.equal(response.status, 200);
    return response.json();
  };
  assert.equal((await device.post(path, { ...body, code })).status, 403);
  const stale = key.authenticate(await options(path, { ...body, preference: "Default" }));
  const proof = key.authenticate(await options());
  assert.equal(
    (await device.post(path, { ...body, preference: "Default", securityKey: stale })).status,
    403,
  );
  assert.equal(
    (await device.post(path, { ...body, preference: "OTP", securityKey: proof })).status,
    403,
  );
  assert.equal((await device.post(path, { ...body, securityKey: proof })).status, 403);
  assert.equal((await status()).preference, "Default");
  const authentic = key.authenticate(await options());
  const write = () => device.post(path, { ...body, securityKey: authentic });
  assert.deepEqual((await Promise.all([write(), write()])).map((r) => r.status).sort(), [200, 403]);
  assert.deepEqual((await status()).methods, ["SecurityKey", "OTP"]);
  const remove = { password: member.password, id: before.securityKeys[0].id };
  const credential = key.authenticate(await options("factor/remove", remove));
  assert.equal(
    (await device.post("factor/remove", { ...remove, securityKey: credential })).status,
    200,
  );
  assert.deepEqual((await status()).methods, ["OTP"]);
  assert.equal((await status()).preference, "Default");
  assert.equal((await server.db.select().from(securityKey)).length, 0);
  assert.equal((await device.post("factor/options", { path: identity + path, body })).status, 403);
});

test("security key · switching to OTP discards the pending signature, and failures share one lockout", async (t) => {
  const { member, device, key } = await setup(t);
  const path = "factor/preference";
  const body = { preference: "OTP", password: member.password };
  const options = () => device.post("factor/options", { path: identity + path, body });
  const pending = key.authenticate(await (await options()).json());
  assert.ok(member.totp);
  const code = member.totp.generate({ timestamp: Date.now() + 30_000 });
  assert.equal((await device.post(path, { ...body, code })).status, 200);
  assert.equal((await device.post(path, { ...body, securityKey: pending })).status, 403);
  // The signature never made it to the authenticator verifier. The OTP
  // invalidated its challenge even though the posted fields stayed the same.
  for (let failure = 2; failure <= 5; failure++) {
    const invalid = failure % 2 ? { securityKey: pending } : { code };
    assert.equal((await device.post(path, { ...body, ...invalid })).status, 403);
    const state = await (await device.post("factor/methods")).json();
    assert.deepEqual(state.methods, failure === 5 ? [] : ["OTP", "SecurityKey"]);
  }
  assert.equal((await options()).status, 429);
});

test("security key · personal login rejects other browsers, forged origins, invalid signatures and replay", async (t) => {
  const { begin, key, lab, server, member } = await setup(t);
  const { browser, ticket } = await begin();
  assert.equal((await lab.client(server).post("factor/options", { ticket })).status, 403);
  const assertion = key.authenticate(
    await (await browser.post("factor/options", { ticket })).json(),
  );
  const finish = () => browser.post("complete-login", { ticket, securityKey: assertion });
  assert.equal((await finish()).status, 200);
  assert.equal((await browser.session())?.user.id, member.id);
  assert.equal((await finish()).status, 401);
  for (const kind of ["signature", "origin", "counter", "user-verification"]) {
    const attempt = await begin();
    const options = await (
      await attempt.browser.post("factor/options", { ticket: attempt.ticket })
    ).json();
    const signed = key.authenticate(
      options,
      kind === "origin" ? { origin: "https://wrong.test" } : {},
      kind === "counter" ? 1 : undefined,
      kind === "user-verification" ? 1 : 5,
    );
    if (kind === "signature") signed.response.response.signature = password();
    const response = await attempt.browser.post("complete-login", {
      ticket: attempt.ticket,
      securityKey: signed,
    });
    assert.equal(response.status, 401, kind);
    assert.ok(!(await attempt.browser.session()));
  }
  const [stored] = await server.db.select().from(securityKey);
  assert.equal(stored?.counter, 1);
  assert.equal(
    (await browser.post("factor/confirm", { id: "x".repeat(24), securityKey: assertion })).status,
    400,
  );
  assert.equal(
    (await browser.post("email/verify", { ticket, securityKey: assertion })).status,
    400,
  );
});

test("security key · native OAuth ticket and subsequent policy step-up use independent, signed assertions", async (t) => {
  const { server, member, key } = await setup(t);
  const owner = await registerUser(server, "rpowner");
  const client = await registerClient(server, owner, "admin", "https://manager.test");
  const rp = await relyingParty(`${origin}/api/auth`, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const start = await rp.begin();
  const challenge = await browser.submit(await browser.visit(start.url), {
    action: "login",
    email: member.email,
    password: member.password,
  });
  assert.equal(challenge.pathname, "/challenge");
  async function sign(page: URL) {
    const flow = page.searchParams.get("flow");
    const methods = await browser.request(`${identity}factor/methods`, { flow });
    assert.deepEqual((await methods.json()).methods, ["OTP", "SecurityKey"]);
    const result = await browser.request(`${identity}factor/options`, { flow });
    assert.equal(result.status, 200);
    return key.authenticate(await result.json());
  }
  const bad = await sign(challenge);
  bad.response.response.signature = password();
  const invalid = await browser.request("/api/v1/interaction", {
    action: "totp",
    flow: challenge.searchParams.get("flow"),
    securityKey: bad,
  });
  assert.equal((await invalid.json()).code, "invalid_challenge");
  const proof = await sign(challenge);
  const consent = await browser.submit(challenge, { action: "totp", securityKey: proof });
  assert.equal(consent.pathname, "/consent");
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  assert.equal((await rp.redeem(callback, start.checks)).claims.sub, member.id);
  const next = await rp.begin();
  const fresh = await browser.visit(next.url);
  assert.equal(fresh.pathname, "/challenge");
  const replay = await browser.request("/api/v1/interaction", {
    action: "totp",
    flow: fresh.searchParams.get("flow"),
    securityKey: proof,
  });
  assert.equal(replay.status, 403);
  const destination = await browser.submit(fresh, {
    action: "totp",
    securityKey: await sign(fresh),
  });
  assert.equal((await rp.redeem(destination, next.checks)).claims.sub, member.id);
});

test("security key · suspended recovery cannot be bypassed by a previously issued assertion", async (t) => {
  const { begin, server, member, key, device } = await setup(t);
  const { browser, ticket } = await begin();
  const signed = key.authenticate(await (await browser.post("factor/options", { ticket })).json());
  await server.db.update(twoFactor).set({ verified: false }).where(eq(twoFactor.userId, member.id));
  assert.equal((await browser.post("complete-login", { ticket, securityKey: signed })).status, 401);
  assert.ok(!(await browser.session()));
  assert.deepEqual((await (await device.post("factor/methods")).json()).methods, []);
});

async function adminLab(t: TestContext) {
  const { member, key, server, credentials, config, device } = await setup(t);
  await server.db.insert(authorityAdmin).values({ userId: member.id });
  const browser = agent(origin, async (req) => {
    req.headers.set("x-seer-private-ingress", config.privateIngressKey);
    return server.handle(req);
  });
  const session = "/api/v1/admin/session";
  const start = await browser.request(`${session}/login`, credentials);
  const { ticket, methods } = await start.json();
  assert.deepEqual(methods, ["OTP", "SecurityKey"]);
  async function sign(path: string, body: object) {
    const response = await browser.request(path, { ...body, action: "options" });
    assert.equal(response.status, 200);
    return key.authenticate(await response.json());
  }
  const login = `${session}/verify`;
  const assertion = await sign(login, { ticket });
  assert.equal((await browser.request(login, { ticket, securityKey: assertion })).status, 200);
  const path = "/api/v1/admin/verification";
  const settings = await (await browser.request(path)).json();
  assert.deepEqual(settings, { platformDefault: "OTP", version: 1 });
  const commandKey = randomUUID();
  const command = (id = commandKey) =>
    server.handle(
      new Request(origin + path, {
        method: "PUT",
        headers: {
          origin,
          cookie: [...browser.jar].map(([k, v]) => `${k}=${v}`).join("; "),
          "x-seer-private-ingress": config.privateIngressKey,
          "if-match": '"1"',
          "idempotency-key": id,
          "content-type": "application/json",
        },
        body: JSON.stringify({ platformDefault: "SecurityKey" }),
      }),
    );
  const verify = "/api/v1/step-up/verify";
  return { server, member, device, config, key, browser, path, command, sign, assertion, verify };
}

test("security key · admin preparations have a separate bound and never authorize a command", async (t) => {
  const { server, device, config, browser, command, sign, verify } = await adminLab(t);
  const personal = agent(origin, (req) => {
    req.headers.set("x-seer-private-ingress", config.privateIngressKey);
    return server.handle(req);
  });
  for (const [k, v] of device.jar) personal.jar.set(k, v);
  const session = "/api/v1/admin/session";
  // One login assertion and eleven high-risk commands fit in the original
  // twelve-attempt window, even with fresh methods and options for each.
  for (let i = 0; i < 12; i++) {
    const id = randomUUID();
    const { challenge, code } = await (await command(id)).json();
    assert.equal(code, "step_up_required");
    assert.equal((await browser.request(verify, { challenge, action: "methods" })).status, 200);
    const securityKey = await sign(verify, { challenge });
    assert.equal((await command(id)).status, 403);
    const submitted = await browser.request(verify, { challenge, securityKey });
    assert.equal(submitted.status, i === 11 ? 429 : 204);
    if (i === 11) {
      assert.equal((await command(id)).status, 403);
      const mixed = { challenge, action: "options", securityKey };
      assert.equal((await browser.request(verify, mixed)).status, 429);
    }
  }
  // Login used one preparation and the twelve commands used twenty-four.
  for (let i = 0; i < 11; i++)
    assert.equal((await personal.request(session, { action: "methods" })).status, 200);
  assert.equal((await personal.request(session, { action: "options" })).status, 429);
  assert.equal((await personal.request(session)).status, 403);
});

test("security key · admin login, operation scope and versioned platform defaults", async (t) => {
  const { server, member, device, key, browser, path, command, sign, assertion, verify } =
    await adminLab(t);
  const { challenge, code } = await (await command()).json();
  assert.equal(code, "step_up_required");
  assert.equal((await browser.request(verify, { challenge, securityKey: assertion })).status, 403);
  const signed = await sign(verify, { challenge });
  assert.equal((await browser.request(verify, { challenge, securityKey: signed })).status, 204);
  assert.equal((await browser.request(verify, { challenge, securityKey: signed })).status, 403);
  assert.equal((await command()).status, 200);
  assert.equal((await command()).status, 200);
  assert.equal((await command(randomUUID())).status, 412);
  assert.deepEqual(await (await browser.request(path)).json(), {
    platformDefault: "SecurityKey",
    version: 2,
  });
  const preference = "factor/preference";
  const preferred = async () => (await (await device.post("factor/status")).json()).preferred;
  assert.equal(await preferred(), "SecurityKey");
  for (const method of ["OTP", "Default"]) {
    const body = { preference: method, password: member.password };
    const options = await device.post("factor/options", { path: identity + preference, body });
    const securityKey = key.authenticate(await options.json());
    assert.equal((await device.post(preference, { ...body, securityKey })).status, 200);
    assert.equal(await preferred(), method === "OTP" ? "OTP" : "SecurityKey");
  }
  const other = await registerUser(server, "otp_only", { totp: true });
  const headers = await privateHeaders(server.auth, other.id);
  const profile = await server.handle(new Request(`${origin}/api/v1/me/profile`, { headers }));
  const { verification: available } = await profile.json();
  assert.deepEqual(available.methods, ["OTP"]);
  assert.equal(available.preferred, "OTP");
});

test("security key · embedded password and email logins require the partitioned challenge and signed parent", async (t) => {
  const { lab, config, key, member } = await setup(t);
  const site = "https://reader.test:4567";
  const settings = { ...config, catalog: catalog(JSON.stringify({ blog: [`${site}/callback`] })) };
  const server = createAuthority(lab.pool, settings);
  const owner = await registerUser(server, "frameowner");
  const client = await registerClient(server, owner, "reader", site);
  await deployLabClients(server, { blog: client });
  await server.db.insert(publishedAccess).values({
    version: (await published(server.db)).version + 1,
    actor: owner.id,
    document: {
      sets: [],
      rules: [],
      apps: [
        {
          minutes: 60,
          clientId: client.id,
          origins: [site],
          privateNetwork: false,
          mfa: false,
          fallback: true,
          order: [],
        },
      ],
    },
  });
  const rp = await relyingParty(`${origin}/api/auth`, client, inProcess(server.handle));
  const base = `${settings.frameOrigin}/api/v1/frame`;
  const jar = new Map<string, string>();
  async function frame(input: string | Record<string, string>, extra: Record<string, string> = {}) {
    const post = typeof input === "object";
    const result = await handleFrame(
      server,
      settings,
      new Request(post ? base : input, {
        headers: {
          host: new URL(base).host,
          "sec-fetch-site": post ? "same-origin" : "cross-site",
          "sec-fetch-dest": "iframe",
          cookie: [...jar.values()].join("; "),
          ...(post && { origin: settings.frameOrigin }),
          ...extra,
        },
        method: post ? "POST" : "GET",
        body: post ? new URLSearchParams(input) : undefined,
      }),
    );
    for (const cookie of result.headers.getSetCookie()) {
      assert.match(cookie, /SameSite=None; Partitioned$/);
      const name = cookie.split("=")[0] ?? "";
      if (/Max-Age=0/i.test(cookie) || cookie.startsWith(`${name}=;`)) jar.delete(name);
      else jar.set(name, cookie.split(";")[0] ?? "");
    }
    return result;
  }
  function redirect(result: Response) {
    assert.equal(result.status, 303);
    return new URL(result.headers.get("location") ?? "");
  }
  const fetchHeaders = { "sec-fetch-dest": "empty" };
  const context = { origin: settings.frameOrigin, crossOrigin: true, topOrigin: site };
  for (const method of ["password", "email"]) {
    jar.clear();
    const start = await rp.begin();
    const page = redirect(await frame(base + start.url.search));
    let flow = page.searchParams.get("flow") ?? "";
    const fields: Record<string, string> = {};
    assert.equal((await frame({ flow, action: "factor-methods" }, fetchHeaders)).status, 403);
    if (method === "password") {
      const next = redirect(
        await frame({ flow, action: "login", email: member.email, password: member.password }),
      );
      flow = next.searchParams.get("flow") ?? "";
    } else {
      const sent = await frame({ flow, action: "email", email: member.email });
      const ticket = (await sent.text()).match(/name="ticket" value="([\w-]+)"/)?.[1];
      assert.ok(ticket);
      assert.equal(
        (await frame({ flow, ticket, action: "factor-options" }, fetchHeaders)).status,
        403,
      );
      await server.deliverMail();
      const mail = lab.inbox.at(-1);
      assert.ok(mail && "code" in mail);
      const checked = await frame({ flow, ticket, action: "verify", code: mail.code });
      const next = (await checked.text()).match(/name="ticket" value="([\w-]+)"/)?.[1];
      assert.ok(next && next !== ticket);
      fields.ticket = next;
    }
    const query = { flow, ...fields, action: "factor-methods" };
    assert.equal((await frame(query)).status, 403);
    assert.equal((await frame(query, { ...fetchHeaders, cookie: "" })).status, 403);
    assert.equal((await frame(query, { ...fetchHeaders, origin: site })).status, 403);
    const allowed = await frame(query, fetchHeaders);
    assert.equal(allowed.status, 200);
    assert.deepEqual((await allowed.json()).methods, ["OTP", "SecurityKey"]);
    async function submit(topOrigin: string) {
      const result = await frame({ ...query, action: "factor-options" }, fetchHeaders);
      assert.equal(result.status, 200);
      const securityKey = key.authenticate(await result.json(), { ...context, topOrigin });
      return frame({
        flow,
        ...fields,
        action: fields.ticket ? "complete" : "totp",
        securityKey: JSON.stringify(securityKey),
      });
    }
    if (method === "password") {
      assert.equal((await submit("https://different.test")).headers.get("location"), null);
      assert.ok(!jar.has("__Host-seer.frame-session"));
    }
    const consent = redirect(await submit(site));
    const callback = redirect(
      await frame({
        flow: consent.searchParams.get("flow") ?? "",
        action: "consent",
        accept: "true",
      }),
    );
    assert.equal((await rp.redeem(callback, start.checks)).claims.sub, member.id);
    assert.equal((await frame(query, fetchHeaders)).status, 403);
  }
});

test("security key · enrollment is bound to this session, cancellable, expiring and device-bound", async (t) => {
  const { server, member, key, device } = await setup(t);
  const other = await privateHeaders(server.auth, member.id);
  const second = hardwareKey(origin);
  async function stage() {
    const path = "factor/register-options";
    const body = { name: "Second", password: member.password };
    const options = await device.post("factor/options", { path: identity + path, body });
    const response = await device.post(path, {
      ...body,
      securityKey: key.authenticate(await options.json()),
    });
    assert.equal(response.status, 200);
    const registration = await response.json();
    assert.deepEqual(
      registration.options.excludeCredentials.map((item: { id: string }) => item.id),
      [key.id],
    );
    return registration;
  }
  const cancelled = await stage();
  assert.equal((await device.post("factor/register-cancel", { id: cancelled.id })).status, 200);
  assert.equal((await device.post("factor/register", second.register(cancelled))).status, 403);
  const moved = second.register(await stage());
  assert.equal(
    (await device.post("factor/register", moved, { cookie: other.get("cookie") ?? "" })).status,
    403,
  );
  assert.equal((await device.post("factor/register", moved)).status, 403);
  const old = await stage();
  await server.db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(eq(verification.identifier, `seer.security-key-register.${digest(old.id)}`));
  assert.equal((await device.post("factor/register", second.register(old))).status, 403);
  const backedUp = second.register(await stage(), undefined, 0x5d);
  assert.equal((await device.post("factor/register", backedUp)).status, 403);
  const keys = await server.db.select().from(securityKey);
  assert.deepEqual(
    keys.map((row) => row.credentialId),
    [key.id],
  );
});

test("security key · an administrator must re-prove a personal session and every password change", async (t) => {
  const { server, config, member, device, key, begin } = await setup(t);
  await server.db.insert(authorityAdmin).values({ userId: member.id });
  const admin = agent(origin, (req) => {
    req.headers.set("x-seer-private-ingress", config.privateIngressKey);
    return server.handle(req);
  });
  for (const [k, v] of device.jar) admin.jar.set(k, v);
  const session = "/api/v1/admin/session";
  const methods = await admin.request(session, { action: "methods" });
  assert.deepEqual((await methods.json()).methods, ["OTP", "SecurityKey"]);
  assert.equal((await admin.request(session)).status, 403);
  const upgrade = key.authenticate(
    await (await admin.request(session, { action: "options" })).json(),
  );
  assert.equal(
    (await admin.request(session, { securityKey: upgrade, code: "123456" })).status,
    400,
  );
  assert.equal((await admin.request(session, { securityKey: upgrade })).status, 200);
  assert.equal((await admin.request(session, { securityKey: upgrade })).status, 403);
  const attempt = await begin();
  const stale = key.authenticate(
    await (await attempt.browser.post("factor/options", { ticket: attempt.ticket })).json(),
  );
  const path = "change-password";
  const body = { password: member.password, newPassword: password() };
  const options = async () =>
    key.authenticate(
      await (await device.post("factor/options", { path: identity + path, body })).json(),
    );
  assert.equal((await device.post(path, { ...body, securityKey: upgrade })).status, 403);
  assert.equal(
    (await device.post(path, { ...body, securityKey: await options(), password: password() }))
      .status,
    403,
  );
  const expired = await options();
  await server.db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(eq(verification.identifier, `seer.security-key.${digest(expired.id)}`));
  assert.equal((await device.post(path, { ...body, securityKey: expired })).status, 403);
  assert.equal((await device.post(path, { ...body, securityKey: await options() })).status, 200);
  assert.ok(!(await device.session()));
  assert.equal((await admin.request(session)).status, 401);
  assert.equal(
    (await attempt.browser.post("complete-login", { ticket: attempt.ticket, securityKey: stale }))
      .status,
    401,
  );
  assert.equal(
    (await device.post("sign-in", { identifier: member.email, password: member.password })).status,
    401,
  );
  assert.equal(
    (await device.post("sign-in", { identifier: member.email, password: body.newPassword })).status,
    202,
  );
});

test("private console · signed origins are bound to the selected entry, never to a caller field", async (t) => {
  const { member, credentials, config, key, lab, server } = await setup(t);
  const alias = "https://admin.example.test";
  for (const value of [
    origin,
    config.frameOrigin,
    "http://admin.example.test",
    "https://127.0.0.1",
    alias + "/",
    alias + ".",
  ]) {
    assert.throws(
      () => createAuthority(lab.pool, { ...config, adminOrigin: value }),
      /dedicated HTTPS hostname/,
    );
  }
  const configured = createAuthority(lab.pool, { ...config, adminOrigin: alias });
  await server.db.insert(authorityAdmin).values({ userId: member.id });
  const login = "/api/v1/admin/session/login";
  const verify = "/api/v1/admin/session/verify";
  let signingOrigin = alias;
  let presented: string | undefined = alias;
  let srv = server;
  const client = agent(origin, (req) => {
    req.headers.set("x-seer-private-ingress", config.privateIngressKey);
    if (presented) req.headers.set("x-seer-admin-origin", presented);
    req.headers.set("origin", signingOrigin);
    return srv.handle(req);
  });
  assert.equal((await client.request(login, credentials)).status, 403);
  srv = configured;
  presented = undefined;
  assert.equal((await client.request(login, credentials)).status, 403);
  presented = alias;
  signingOrigin = origin;
  assert.equal((await client.request(login, credentials)).status, 403);
  signingOrigin = alias;
  const start = await client.request(login, credentials);
  assert.equal(start.status, 202);
  const { ticket } = await start.json();
  const requestOptions = async () => {
    const response = await client.request(verify, { ticket, action: "options" });
    assert.equal(response.status, 200);
    return response.json();
  };
  const options = await requestOptions();
  assert.equal(options.options.rpId, new URL(origin).hostname);
  const wrong = key.authenticate(options);
  assert.equal((await client.request(verify, { ticket, securityKey: wrong })).status, 403);
  const next = await client.request(login, credentials);
  const nextTicket = (await next.json()).ticket;
  const fresh = await client.request(verify, { ticket: nextTicket, action: "options" });
  assert.equal(fresh.status, 200);
  const signed = key.authenticate(await fresh.json(), { origin: alias });
  assert.equal(
    (await client.request(verify, { ticket: nextTicket, securityKey: signed })).status,
    200,
  );
});
