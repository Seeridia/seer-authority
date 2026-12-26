import assert from "node:assert/strict";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { published } from "@/server/access/rules";
import { principal, publishedAccess } from "@/server/db/schema";
import { issuer, origin, postAccess, readerCode, server, userInfo } from "./support/authority";
import { registerClient, registerUser } from "./support/fixtures";
import { agent, inProcess, relyingParty } from "./support/protocol";

test("V04 · a reader cannot reuse the central session for the management client", async () => {
  const user = await registerUser(server, "ordinary");
  const app = await registerClient(server, user, "admin", "https://restricted.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const login = await browser.visit(url);
  const denied = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.equal(denied.origin, app.origin);
  assert.equal(denied.searchParams.get("error"), "access_denied");
  assert.equal(denied.searchParams.get("state"), checks.expectedState);
  assert.equal(denied.searchParams.has("code"), false);
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.equal(silent.searchParams.get("error"), "access_denied");
});

test("V04 · password MFA is bound to this browser and one login transaction", async () => {
  const owner = await registerUser(server, "operator-owner");
  const client = await registerClient(server, owner, "admin", "https://manager.test");
  const user = await registerUser(server, "operator", { totp: true, group: "community-managers" });
  assert.ok(user.totp);
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const login = await browser.visit(url);
  const challenge = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.equal(challenge.pathname, "/challenge");
  const code = user.totp.generate();
  const moved = await agent(origin, server.handle).request("/api/v1/interaction", {
    flow: challenge.searchParams.get("flow"),
    action: "totp",
    code,
  });
  assert.equal(moved.status, 403);
  const consent = await browser.submit(challenge, { action: "totp", code });
  assert.equal(consent.pathname, "/consent");
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const { claims } = await rp.redeem(callback, checks);
  assert.equal(claims.sub, user.id);
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.equal(silent.searchParams.get("error"), "interaction_required");
});

test("W6 · reader SSO needs fresh proof when bound to MFA and fails closed without a binding", async () => {
  const owner = await registerUser(server, "proof-owner");
  const user = await registerUser(server, "proof-reader", { totp: true });
  assert.ok(user.totp);
  const client = await registerClient(server, owner, "reader", "https://proof.test");
  const { book, version } = await published(server.db);
  const binding = book.apps.find((b) => b.clientId === client.id);
  assert.ok(binding?.fallback);
  binding.mfa = true;
  await server.db
    .insert(publishedAccess)
    .values({ version: version + 1, actor: owner.id, document: book });

  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const login = await browser.visit((await rp.begin()).url);
  const challenge = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const otp = user.totp.generate();
  const consent = await browser.submit(challenge, { action: "totp", code: otp });
  assert.equal(consent.pathname, "/consent");
  await browser.submit(consent, { action: "consent", accept: true });

  const { url, checks } = await rp.begin();
  const step = await browser.visit(url);
  assert.equal(step.pathname, "/challenge");
  const replay = await browser.request("/api/v1/interaction", {
    action: "totp",
    flow: step.searchParams.get("flow"),
    code: otp,
  });
  assert.equal((await replay.json()).code, "invalid_challenge");
  const callback = await browser.submit(step, {
    action: "totp",
    code: user.totp.generate({ timestamp: Date.now() + 30_000 }),
  });
  const { tokens } = await rp.redeem(callback, checks);
  const exchange = await postAccess("exchange", client.service, { idToken: tokens.id_token });
  assert.equal(exchange.status, 201);
  const { accessId, maxAgeSeconds } = await exchange.json();
  assert.equal(maxAgeSeconds, 0);

  book.apps = book.apps.filter((b) => b.clientId !== client.id);
  await server.db
    .insert(publishedAccess)
    .values({ version: version + 2, actor: owner.id, document: book });
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  assert.equal((await userInfo(tokens.access_token)).status, 401);
  const denied = await browser.visit((await rp.begin()).url);
  assert.equal(denied.searchParams.get("error"), "access_denied");
});

test("V04 · parallel A/B and B/B tabs cannot reuse one step, even after consent", async () => {
  const user = await registerUser(server, "tabs", { totp: true, group: "community-managers" });
  const owner = await registerUser(server, "tabs-owner");
  const reader = await registerClient(server, owner, "reader", "https://read-tabs.test");
  const admin = await registerClient(server, owner, "admin", "https://admin-tabs.test");
  const a = await relyingParty(issuer, reader, inProcess(server.handle));
  const b = await relyingParty(issuer, admin, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const start = await a.begin();
  const login = await browser.visit(start.url);
  const loginMfa = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.ok(user.totp);
  const device = user.totp;
  const base = device.generate();
  const consentA = await browser.submit(loginMfa, { action: "totp", code: base });
  const attempts = await Promise.all([b.begin(), b.begin()]);
  const [one, two] = await Promise.all([
    browser.visit(attempts[0].url),
    browser.visit(attempts[1].url),
  ]);
  assert.equal(one.pathname, "/challenge");
  assert.equal(two.pathname, "/challenge");
  const submit = (page: URL, code: string) =>
    browser.request("/api/v1/interaction", {
      action: "totp",
      flow: page.searchParams.get("flow"),
      code,
    });
  assert.equal((await submit(one, base)).status, 403);
  assert.equal((await submit(consentA, base)).status, 403);
  const token = device.generate({ timestamp: Date.now() + 30000 });
  const firstName = `__Host-seer.flow.${one.searchParams.get("flow")}`;
  const secondName = `__Host-seer.flow.${two.searchParams.get("flow")}`;
  const original = browser.jar.get(firstName);
  const substitute = browser.jar.get(secondName);
  assert.ok(original && substitute && original !== substitute);
  browser.jar.set(firstName, substitute);
  assert.equal((await submit(one, token)).status, 403);
  browser.jar.set(firstName, original);
  const responses = await Promise.all([submit(one, token), submit(two, token)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [200, 403]);
  const winner = responses[0].ok ? 0 : 1;
  const consentB = new URL((await responses[winner].json()).location);
  assert.equal(consentB.pathname, "/consent");
  const doneA = await browser.submit(consentA, { action: "consent", accept: true });
  const doneB = await browser.submit(consentB, { action: "consent", accept: true });
  const resultA = await a.redeem(doneA, start.checks);
  const resultB = await b.redeem(doneB, attempts[winner].checks);
  assert.equal(resultA.claims.sid, resultB.claims.sid);
  assert.notEqual(resultA.claims.aud, resultB.claims.aud);
  assert.equal(
    (await browser.visit((await b.begin("none")).url)).searchParams.get("error"),
    "interaction_required",
  );
});

test("V04 · cancelling login consumes its continuation and cannot be undone by Back", async () => {
  const user = await registerUser(server, "cancel-login");
  const app = await registerClient(server, user, "reader", "https://cancel.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const page = await browser.visit(url);
  const saved = new Map(browser.jar);
  const denied = await browser.submit(page, { action: "cancel" });
  assert.equal(denied.origin + denied.pathname, app.callback);
  assert.equal(denied.searchParams.get("state"), checks.expectedState);
  assert.equal(denied.searchParams.get("error"), "access_denied");
  for (const [key, value] of saved) browser.jar.set(key, value);
  const stale = await browser.request("/api/v1/interaction", {
    flow: page.searchParams.get("flow"),
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.equal(stale.status, 403);
});

test("V04 · duplicate login submissions consume only one browser step", async () => {
  const user = await registerUser(server, "double-click");
  const app = await registerClient(server, user, "reader", "https://duplicate.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const page = await browser.visit((await rp.begin()).url);
  const submit = () =>
    browser.request("/api/v1/interaction", {
      flow: page.searchParams.get("flow"),
      action: "login",
      email: user.email,
      password: user.password,
    });
  const statuses = (await Promise.all([submit(), submit()])).map((res) => res.status).sort();
  assert.deepEqual(statuses, [200, 403]);
});

test("V04 · forced login rotates the session and a pending challenge cannot replace another account", async () => {
  const { user, client, browser, start, callback, rp } = await readerCode("rotate");
  const old = await rp.redeem(callback, start.checks);
  const idToken = old.tokens.id_token;
  const oldAccess = await postAccess("exchange", client.service, { idToken });
  assert.equal(oldAccess.status, 201);
  const { accessId } = await oldAccess.json();
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.equal(silent.searchParams.has("code"), true);
  const oldTab = await browser.visit((await rp.begin("consent")).url);
  const forced = await browser.visit((await rp.begin("login")).url);
  assert.equal(forced.pathname, "/sign-in");
  const fresh = await browser.submit(forced, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.ok(fresh.searchParams.has("code"));
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  assert.equal(
    (
      await browser.request("/api/v1/interaction", {
        flow: oldTab.searchParams.get("flow"),
        action: "consent",
        accept: true,
      })
    ).status,
    403,
  );

  const other = await registerUser(server, "rotate-second", { totp: true });
  assert.ok(other.totp);
  const challenge = await browser.submit(await browser.visit((await rp.begin("login")).url), {
    action: "login",
    email: other.email,
    password: other.password,
  });
  assert.equal(challenge.pathname, "/challenge");
  const login = await browser.visit((await rp.begin("login")).url);
  const restored = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.ok(restored.searchParams.has("code"));
  assert.equal(
    (
      await browser.request("/api/v1/interaction", {
        flow: challenge.searchParams.get("flow"),
        action: "totp",
        code: other.totp.generate(),
      })
    ).status,
    403,
  );
});

test("V04 · a compliant group client receives only its own approved group through UserInfo", async () => {
  const user = await registerUser(server, "groups", { totp: true, group: "project-owners" });
  await server.setMembership(user.id, "extra-role", true);
  const owner = await registerUser(server, "groups-owner");
  const client = await registerClient(server, owner, "admin", "https://groups.test", undefined, {
    group: "project-owners",
    groups: true,
  });
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const challenge = await browser.submit(await browser.visit(url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.ok(user.totp);
  const consent = await browser.submit(challenge, { action: "totp", code: user.totp.generate() });
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const { profile, claims, tokens } = await rp.redeem(callback, checks);
  assert.deepEqual(profile.groups, ["project-owners"]);
  assert.equal(claims.groups, undefined);
  await server.setMembership(user.id, "project-owners", false);
  assert.equal((await userInfo(tokens.access_token)).status, 401);
});

test("V04 · expired versions are terminal and TOTP throttling is distinct from a retryable input error", async () => {
  const user = await registerUser(server, "retry-step", {
    totp: true,
    group: "community-managers",
  });
  assert.ok(user.totp);
  const owner = await registerUser(server, "retry-owner");
  const client = await registerClient(server, owner, "admin", "https://retry.test");
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const step = await browser.submit(await browser.visit((await rp.begin()).url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const form = (page: URL, code: string) =>
    browser.request("/api/v1/interaction", {
      flow: page.searchParams.get("flow"),
      action: "totp",
      code,
    });
  const device = user.totp;
  const candidates = new Set(
    [-1, 0, 1, 2].map((delta) => device.generate({ timestamp: Date.now() + delta * 30_000 })),
  );
  const wrong = ["800000", "800001", "800002", "800003", "800004"].find(
    (code) => !candidates.has(code),
  );
  assert.ok(wrong);
  const mistake = await form(step, wrong);
  assert.equal((await mistake.json()).code, "invalid_challenge");
  const consent = await browser.submit(step, { action: "totp", code: device.generate() });
  const first = await browser.submit(consent, { action: "consent", accept: true });
  assert.ok(first.searchParams.has("code"));
  const pre = await browser.visit((await rp.begin()).url);
  await server.withdraw(user.id, client.id);
  const expired = await form(pre, wrong);
  assert.equal((await expired.json()).code, "expired_flow");
  const fresh = await browser.visit((await rp.begin()).url);
  for (let i = 0; i < 4; i++) {
    const failed = await form(fresh, wrong);
    assert.equal(failed.status, 403);
    assert.equal((await failed.json()).code, "invalid_challenge");
  }
  const limited = await form(fresh, wrong);
  assert.equal(limited.status, 429);
  assert.equal((await limited.json()).code, "rate_limited");
  assert.ok(Number(limited.headers.get("retry-after")) > 0);
  const another = await browser.visit((await rp.begin()).url);
  assert.equal(
    (await form(another, device.generate({ timestamp: Date.now() + 30_000 }))).status,
    429,
  );
});

test("V04 · public direct continuation, consent and challenge endpoints stay closed", async () => {
  const user = await registerUser(server, "direct");
  for (const path of [
    "/oauth2/continue",
    "/oauth2/consent",
    "/two-factor/verify-totp",
    "/sign-in/email",
    "/oauth2/authorize",
    "/oauth2/introspect",
    "/oauth2/revoke",
    "/oauth2/end-session",
    "/token",
  ]) {
    const result = await server.handle(
      new Request(issuer + path, {
        method: "POST",
        headers: { cookie: user.cookie, origin, "content-type": "application/json" },
        body: "{}",
      }),
    );
    assert.equal(result.status, 404, path);
    assert.equal(result.headers.get("location"), null);
  }
  for (const path of ["/api/v1/interaction", "/api/auth/sign-out"]) {
    const request = new Request(origin + path, {
      method: "POST",
      headers: {
        cookie: user.cookie,
        origin: "https://other.test",
        "content-type": "application/json",
      },
      body: "{}",
    });
    assert.equal((await server.handle(request)).status, 403);
  }
  assert.ok(await server.auth.api.getSession({ headers: new Headers({ cookie: user.cookie }) }));
});

test("V09 · provider failures count once and the business lock stops a native TOTP login", async () => {
  const user = await registerUser(server, "native-budget", {
    totp: true,
    group: "community-managers",
  });
  const device = user.totp;
  assert.ok(device);
  const owner = await registerUser(server, "native-owner");
  const client = await registerClient(server, owner, "admin", "https://native-budget.test");
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const challenge = await browser.submit(await browser.visit((await rp.begin()).url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const submit = (code: string) =>
    browser.request("/api/v1/interaction", {
      action: "totp",
      flow: challenge.searchParams.get("flow"),
      code,
    });
  const valid = new Set(
    [-1, 0, 1, 2].map((d) => device.generate({ timestamp: Date.now() + d * 30_000 })),
  );
  const wrong = ["800000", "800001", "800002", "800003", "800004"].find((code) => !valid.has(code));
  assert.ok(wrong);
  assert.equal((await submit(wrong)).status, 403);
  const target = eq(principal.userId, user.id);
  const [account] = await server.db.select().from(principal).where(target);
  assert.equal(account?.challengeFailures, 1);
  await server.db
    .update(principal)
    .set({ retryAt: new Date(Date.now() + 60_000) })
    .where(target);
  assert.equal((await submit(device.generate())).status, 429);
  assert.equal((await browser.request("/api/v1/me/sessions")).status, 403);
});

test("V09 · a repeated native step counts once, mints no session and eventually throttles", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const member = await registerUser(server, "native-reuse", {
    totp: true,
    group: "community-managers",
  });
  const device = member.totp;
  assert.ok(device);
  const owner = await registerUser(server, "native-reuse-owner");
  const client = await registerClient(server, owner, "admin", "https://native-reuse.test");
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const code = device.generate();
  const run = async () => {
    const browser = agent(origin, server.handle);
    const step = await browser.submit(await browser.visit((await rp.begin()).url), {
      action: "login",
      email: member.email,
      password: member.password,
    });
    const response = await browser.request("/api/v1/interaction", {
      action: "totp",
      flow: step.searchParams.get("flow"),
      code,
    });
    return { browser, response };
  };
  assert.equal((await run()).response.status, 200);
  for (let i = 1; i <= 5; i++) {
    const { browser, response } = await run();
    const [account] = await server.db
      .select()
      .from(principal)
      .where(eq(principal.userId, member.id));
    assert.equal(account?.challengeFailures, i % 5);
    assert.equal(response.status, i === 5 ? 429 : 401);
    assert.equal((await browser.request("/api/v1/me/sessions")).status, 403);
    assert.equal(!!account?.retryAt, i === 5);
  }
});
