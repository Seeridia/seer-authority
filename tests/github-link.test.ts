import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { TOTP, URI } from "otpauth";
import { createAuthority } from "@/server/authority";
import { account, twoFactor } from "@/server/db/auth-schema";
import { browserStep } from "@/server/db/schema";
import type { GithubIdentity, GithubProvider } from "@/server/identity/github";
import { registerClient, registerUser } from "./support/fixtures";
import { authorize, beginLink, link, ticket as readTicket, targetProof } from "./support/link";
import { enroll, memberLab, memberOrigin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

const base = "/api/v1/identity/github/";
const githubIssuer = "https://github.com/login/oauth";
async function setup(t: TestContext) {
  const lab = await memberLab(t);
  const owner = await enroll(lab, "octocat");
  let profile: GithubIdentity | undefined = { id: "941", email: owner.email };
  const verifiers = new Set<string>();
  let exchanges = 0;
  const github: GithubProvider = {
    async authorize(state, verifier) {
      verifiers.add(verifier);
      const url = new URL("https://github.com/login/oauth/authorize");
      url.searchParams.set("state", state);
      return url;
    },
    async identify(code, verifier) {
      assert.ok(code && verifiers.delete(verifier));
      ++exchanges;
      if (!profile) throw new Error("Identity unavailable");
      return profile;
    },
  };
  const server = createAuthority(lab.pool, { ...lab.config, github });
  const browser = () => agent(memberOrigin, server.handle);
  const device = browser();
  const proof = { password: owner.phrase };
  const signed = await device.request("/api/v1/identity/sign-in", owner.credentials);
  assert.equal(signed.status, 200);
  async function start(client: ReturnType<typeof browser>, data: object = {}) {
    const res = await client.request(`${base}start`, data);
    assert.equal(res.status, 200);
    const { location } = await res.json();
    const state = new URL(location).searchParams.get("state");
    assert.ok(state);
    const url = new URL(`${base}callback`, memberOrigin);
    url.searchParams.set("code", password());
    url.searchParams.set("state", state);
    url.searchParams.set("iss", githubIssuer);
    return url;
  }
  async function prepare() {
    const linkTicket = await beginLink(device, true);
    return readTicket(
      await device.request("/api/v1/identity/sign-in", { ...owner.credentials, linkTicket }),
    );
  }
  async function bind() {
    const ticket = await targetProof(device, await prepare());
    assert.equal((await link(device, "confirm", ticket)).status, 200);
  }
  return {
    prepare,
    bind,
    lab,
    owner,
    device,
    server,
    browser,
    start,
    proof,
    exchanges: () => exchanges,
    profile: (next: GithubIdentity | undefined) => {
      profile = next;
    },
  };
}

test("V08 · GitHub never merges matching addresses, binds on reauthentication, and unlinks with session invalidation", async (t) => {
  const { device, owner, browser, start, prepare, exchanges, profile, server } = await setup(t);
  const client = browser();
  const callback = await authorize(device, await prepare());
  assert.equal((await client.visit(callback)).pathname, "/sign-in/github");
  assert.equal(exchanges(), 0);
  const next = await device.visit(callback);
  const id = next.searchParams.get("ticket");
  assert.ok(id);
  assert.equal((await device.visit(callback)).searchParams.get("result"), "failed");
  assert.equal(exchanges(), 1);
  assert.equal((await link(device, "confirm", id)).status, 200);
  const [row] = await server.db.select().from(account).where(eq(account.providerId, "github"));
  assert.ok(row && !row.accessToken && !row.refreshToken);
  profile({ id: "941" });
  assert.equal((await client.visit(await start(client))).pathname, "/account/overview");
  assert.equal((await client.request("/api/v1/me/sessions")).status, 200);
  const linkTicket = await beginLink(device, true, null, "unlink");
  const confirm = await readTicket(
    await device.request("/api/v1/identity/sign-in", { ...owner.credentials, linkTicket }),
  );
  assert.equal((await link(device, "confirm", confirm)).status, 200);
  assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
  assert.equal((await link(device, "confirm", id)).status, 400);
  profile({ id: "941", email: owner.email });
  assert.equal((await client.visit(await start(client))).pathname, "/account/overview");
  const [fresh] = await server.db.select().from(account).where(eq(account.providerId, "github"));
  assert.ok(fresh && fresh.userId !== row.userId);
  assert.equal((await device.request("/api/v1/identity/remove-credential", {})).status, 404);
});

test("V08 · missing upstream email still requires explicit confirmation by the initiating browser", async (t) => {
  const { device, prepare, profile, browser, server } = await setup(t);
  profile({ id: "174" });
  const proof = await targetProof(device, await prepare());
  assert.equal((await link(browser(), "confirm", proof)).status, 400);
  assert.equal(
    (await server.db.select().from(account).where(eq(account.providerId, "github"))).length,
    0,
  );
  assert.equal((await link(device, "confirm", proof)).status, 200);
  assert.equal((await link(device, "confirm", proof)).status, 400);
});

test("V08 · GitHub requires a single exact issuer before consuming login or denial state", async (t) => {
  const { browser, start, exchanges } = await setup(t);
  const client = browser();
  for (const denial of [true, false]) {
    const valid = await start(client);
    if (denial) {
      valid.searchParams.delete("code");
      valid.searchParams.set("error", "access_denied");
    }
    for (const issuers of [
      [],
      ["https://github.com"],
      [`${githubIssuer}/`],
      [githubIssuer, githubIssuer],
    ]) {
      const invalid = new URL(valid);
      invalid.searchParams.delete("iss");
      for (const issuer of issuers) invalid.searchParams.append("iss", issuer);
      assert.equal((await client.visit(invalid)).searchParams.get("result"), "failed");
      assert.equal(exchanges(), 0);
    }
    const next = await client.visit(valid);
    if (denial) assert.equal(next.searchParams.get("result"), "cancel");
    else assert.equal(next.pathname, "/account/overview");
    assert.equal((await client.visit(valid)).searchParams.get("result"), "failed");
    assert.equal(exchanges(), denial ? 0 : 1);
  }
});

test("V08 · cancelled or stale GitHub callbacks have no exchange or binding effect", async (t) => {
  const { device, prepare, proof, exchanges, server } = await setup(t);
  const callback = await authorize(device, await prepare());
  const denied = new URL(callback);
  denied.searchParams.delete("code");
  denied.searchParams.set("error", "access_denied");
  assert.equal((await device.visit(denied)).searchParams.get("result"), "cancel");
  assert.equal((await device.visit(callback)).searchParams.get("result"), "failed");
  assert.equal(exchanges(), 0);
  const stale = await authorize(device, await prepare());
  assert.ok((await device.request("/api/v1/me/logout-all", proof)).ok);
  assert.equal((await device.visit(stale)).searchParams.get("result"), "failed");
  assert.equal(
    (await server.db.select().from(account).where(eq(account.providerId, "github"))).length,
    0,
  );
});

test("V08 · GitHub returns to the same sealed OIDC client through consent, state, nonce and PKCE", async (t) => {
  const { server, bind, start, browser } = await setup(t);
  await bind();
  const registrar = await registerUser(server, "registrar");
  const reader = await registerClient(server, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, reader, inProcess(server.handle));
  const client = browser();
  const oidc = await rp.begin("login");
  const login = await client.visit(oidc.url);
  const next = await client.visit(await start(client, { flow: login.searchParams.get("flow") }));
  assert.equal(next.pathname, "/consent");
  const callback = await client.submit(next, { action: "consent", accept: true });
  const { claims } = await rp.redeem(callback, oidc.checks);
  assert.ok(claims.sub);
});

test("GitHub failure · retry with a fresh authorization or cancel the original app request", async (t) => {
  const { server, bind, start, browser, profile, exchanges } = await setup(t);
  await bind();
  const registrar = await registerUser(server, "registrar");
  const reader = await registerClient(server, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, reader, inProcess(server.handle));
  for (const action of ["retry", "cancel"]) {
    const client = browser();
    const { url, checks } = await rp.begin("login");
    const flow = (await client.visit(url)).searchParams.get("flow");
    assert.ok(flow);
    const callback = await start(client, { flow });
    profile(undefined);
    const recovery = await client.visit(callback);
    assert.equal(recovery.href, `${memberOrigin}/sign-in?flow=${flow}&failed=github`);
    const attempts = exchanges();
    assert.equal(
      (await client.visit(callback)).href,
      `${memberOrigin}/sign-in/github?result=failed`,
    );
    assert.equal(exchanges(), attempts);
    if (action === "cancel") {
      const denied = await client.submit(recovery, { action });
      assert.equal(denied.origin + denied.pathname, reader.callback);
      assert.equal(denied.searchParams.get("error"), "access_denied");
      assert.equal(denied.searchParams.get("state"), checks.expectedState);
      assert.equal((await client.request(`${base}start`, { flow })).status, 403);
      continue;
    }
    profile({ id: "941" });
    const retry = await start(client, { flow: recovery.searchParams.get("flow") });
    assert.notEqual(retry.searchParams.get("state"), callback.searchParams.get("state"));
    const consent = await client.visit(retry);
    assert.equal(consent.pathname, "/consent");
    const redirect = await client.submit(consent, { action: "consent", accept: true });
    const { claims } = await rp.redeem(redirect, checks);
    assert.equal(claims.nonce, checks.expectedNonce);
  }
});

test("GitHub failure · no app recovery without the original browser, session and live step", async (t) => {
  const { server, start, browser, profile, owner } = await setup(t);
  const registrar = await registerUser(server, "registrar");
  const reader = await registerClient(server, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, reader, inProcess(server.handle));
  profile(undefined);
  const fallback = `${memberOrigin}/sign-in/github?result=failed`;
  const direct = browser();
  assert.equal((await direct.visit(await start(direct))).href, fallback);
  for (const reason of ["missing", "expired", "changed"]) {
    const client = browser();
    const flow = (await client.visit((await rp.begin("login")).url)).searchParams.get("flow");
    assert.ok(flow);
    const callback = await start(client, { flow });
    assert.equal((await browser().visit(callback)).href, fallback);
    if (reason === "missing") assert.ok(client.jar.delete(`__Host-seer.flow.${flow}`));
    if (reason === "expired")
      await server.db
        .update(browserStep)
        .set({ expiresAt: new Date(0) })
        .where(eq(browserStep.id, flow));
    if (reason === "changed")
      assert.ok((await client.request("/api/v1/identity/sign-in", owner.credentials)).ok);
    assert.equal((await client.visit(callback)).href, fallback);
  }
});

test("V09 · GitHub cannot start a manager session without TOTP, and revocation interrupts an issued challenge", async (t) => {
  const { server, device, bind, start, proof, browser } = await setup(t);
  await bind();
  const [linked] = await server.db
    .select({ id: account.userId })
    .from(account)
    .where(eq(account.providerId, "github"));
  if (!linked) throw new Error("Missing linked fixture");
  const enroll = await device.request("/api/v1/identity/factor/start", proof);
  const { id, totpURI } = await enroll.json();
  const factor = URI.parse(totpURI);
  if (!(factor instanceof TOTP)) throw new Error("Missing authenticator");
  const activated = await device.request("/api/v1/identity/factor/confirm", {
    id,
    code: factor.generate({ timestamp: Date.now() - 30000 }),
  });
  assert.equal(activated.status, 200);
  const registrar = await registerUser(server, "registrar");
  const manager = await registerClient(server, registrar, "admin", "https://manager.test");
  await server.setMembership(linked.id, "community-managers", true);
  const rp = await relyingParty(`${memberOrigin}/api/auth`, manager, inProcess(server.handle));
  const pending = async () => {
    const client = browser();
    const oidc = await rp.begin("login");
    const login = await client.visit(oidc.url);
    const next = await client.visit(await start(client, { flow: login.searchParams.get("flow") }));
    assert.equal(next.pathname, "/sign-in/factor");
    assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
    return {
      client,
      oidc,
      finish: (code: string) =>
        client.request("/api/v1/identity/complete-login", {
          ticket: next.searchParams.get("ticket"),
          code,
        }),
    };
  };
  const suspended = await pending();
  const owned = eq(twoFactor.userId, linked.id);
  await server.db
    .update(twoFactor)
    .set({ lockedUntil: new Date(Date.now() + 60_000) })
    .where(owned);
  assert.equal((await suspended.finish(factor.generate())).status, 429);
  assert.equal((await suspended.client.request("/api/v1/me/sessions")).status, 403);
  await server.db.update(twoFactor).set({ lockedUntil: null }).where(owned);
  const first = await pending();
  const result = await first.finish(factor.generate());
  assert.equal(result.status, 200);
  const approval = new URL((await result.json()).location);
  assert.equal(approval.pathname, "/consent");
  const callback = await first.client.submit(approval, { action: "consent", accept: true });
  const { claims } = await rp.redeem(callback, first.oidc.checks);
  assert.ok(claims.sub);
  const stale = await pending();
  await server.setMembership(linked.id, "community-managers", false);
  await server.setMembership(linked.id, "community-managers", true);
  assert.equal(
    (await stale.finish(factor.generate({ timestamp: Date.now() + 30000 }))).status,
    403,
  );
  assert.equal((await stale.client.request("/api/v1/me/sessions")).status, 403);
});

test("GitHub signup · password ownership and a separate confirmation link only the chosen user", async (t) => {
  const { owner, server, start, browser, profile, device } = await setup(t);
  const user = browser();
  profile({ id: "811", login: "lin-works" });
  const linkTicket = await beginLink(user);
  assert.equal((await link(device, "inspect", linkTicket)).status, 400);
  assert.equal((await link(user, "authorize", linkTicket)).status, 403);
  const verify = (pw: string) =>
    user.request("/api/v1/identity/sign-in", {
      identifier: owner.username,
      password: pw,
      linkTicket,
    });
  assert.equal((await verify(password())).status, 401);
  const next = await readTicket(await verify(owner.phrase));
  assert.notEqual(next, linkTicket);
  assert.equal((await link(user, "inspect", linkTicket)).status, 400);
  assert.equal((await user.request("/api/v1/me/sessions")).status, 403);
  const proof = await targetProof(user, next);
  const preview = await (await link(user, "inspect", proof)).json();
  assert.equal(preview.stage, "confirm");
  assert.equal(preview.account.username, owner.username);
  assert.equal(preview.login, "lin-works");
  assert.equal(
    (await server.db.select().from(account).where(eq(account.providerId, "github"))).length,
    0,
  );
  assert.equal(
    (await user.request(base + "signup", { ticket: proof, username: "wrong" })).status,
    400,
  );
  assert.equal((await link(device, "confirm", proof)).status, 400);
  const accepted = await link(user, "confirm", proof);
  assert.equal(accepted.status, 200);
  assert.equal((await accepted.json()).location, "/account/overview");
  assert.equal((await link(user, "confirm", proof)).status, 400);
  assert.equal((await device.request("/api/v1/me/sessions")).status, 403);
  assert.equal((await user.request("/api/v1/me/sessions")).status, 200);
  const returning = browser();
  assert.equal((await returning.visit(await start(returning))).pathname, "/account/overview");
});

test("GitHub signup · MFA, explicit confirmation and the original client survive the link's own version rotation", async (t) => {
  const { server, browser } = await setup(t);
  const owner = await registerUser(server, "second-factor", { totp: true });
  const registrar = await registerUser(server, "new-registrar");
  const rpClient = await registerClient(server, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, rpClient, inProcess(server.handle));
  const client = browser();
  const oidc = await rp.begin("login");
  const login = await client.visit(oidc.url);
  const linkTicket = await beginLink(client, false, login.searchParams.get("flow"));
  const signed = await client.request("/api/v1/identity/sign-in", {
    identifier: owner.email,
    password: owner.password,
    linkTicket,
  });
  assert.equal(signed.status, 202);
  const challenge = new URL((await signed.json()).location, memberOrigin);
  const ticket = challenge.searchParams.get("ticket");
  assert.equal((await link(client, "confirm", linkTicket)).status, 400);
  assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
  const mfa = await client.request("/api/v1/identity/complete-login", {
    ticket,
    code: owner.totp?.generate(),
  });
  assert.equal(mfa.status, 200);
  const checked = await readTicket(mfa);
  assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
  const linked = await link(client, "confirm", await targetProof(client, checked));
  assert.equal(linked.status, 200);
  const consent = new URL((await linked.json()).location, memberOrigin);
  assert.equal(consent.pathname, "/consent");
  const redirect = await client.submit(consent, { action: "consent", accept: true });
  const { claims } = await rp.redeem(redirect, oidc.checks);
  assert.equal(claims.sub, owner.id);
});

test("GitHub signup · revoked target, changed browser session, expired proof and cancellation cannot bind", async (t) => {
  const { server, browser, owner, lab } = await setup(t);
  const client = browser();
  const begin = () => beginLink(client);
  const cancelled = await begin();
  assert.equal((await link(client, "cancel", cancelled)).status, 200);
  assert.equal((await link(client, "inspect", cancelled)).status, 400);
  const expired = await begin();
  await lab.pool.query(
    "UPDATE verification SET expires_at=(now() at time zone 'UTC')-interval '5 seconds' WHERE identifier LIKE 'seer.link.%'",
  );
  assert.equal((await link(client, "inspect", expired)).status, 400);
  const linkTicket = await begin();
  const next = await client.request("/api/v1/identity/sign-in", {
    ...owner.credentials,
    linkTicket,
  });
  const ticket = new URL((await next.json()).location, memberOrigin).searchParams.get("ticket");
  const { rows } = await lab.pool.query('SELECT id FROM "user" WHERE username=$1', [
    owner.username,
  ]);
  await server.disableAccount(rows[0].id, true);
  await server.disableAccount(rows[0].id, false);
  assert.equal((await link(client, "inspect", ticket ?? "")).status, 400);
  const swapped = await begin();
  assert.equal((await client.request("/api/v1/identity/sign-in", owner.credentials)).status, 200);
  assert.equal((await link(client, "inspect", swapped)).status, 400);
  const changed = await begin();
  await lab.pool.query(
    "UPDATE access_principal SET security_version=security_version+1 WHERE user_id=$1",
    [rows[0].id],
  );
  assert.equal((await link(client, "inspect", changed)).status, 400);
  assert.equal(
    (await server.db.select().from(account).where(eq(account.providerId, "github"))).length,
    0,
  );
});
