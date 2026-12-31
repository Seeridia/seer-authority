import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { and, eq } from "drizzle-orm";
import { createAuthority, type Settings } from "@/server/authority";
import { account, oauthAccessToken, oauthRefreshToken, session } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { loginSource, pending } from "@/server/db/schema";
import {
  allowedConnections,
  type ConnectionPolicy,
  connectionImpact,
  connectionVersion,
  readConnectionPolicy,
  recordLoginSource,
  writeConnectionPolicy,
} from "@/server/identity/connection-policy";
import type { Connection } from "@/server/identity/providers";
import { digest } from "@/server/provider/request";
import { type Client, registerClient, registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { agent, inProcess, relyingParty } from "./support/protocol";

const origin = "https://issuer.test";
const issuer = `${origin}/api/auth`;
const serviceOrigin = "https://service.test";
const github = {
  async authorize(state: string) {
    const url = new URL("https://github.com/login/oauth/authorize");
    url.searchParams.set("state", state);
    return url;
  },
  async identify() {
    return { id: "154" };
  },
};
const campus: Connection = {
  id: "campus",
  label: "Campus",
  adapter: "oidc",
  providerId: `oidc:${digest("https://campus.test")}`,
  status: "ready",
  revision: digest("first"),
  provider: github,
};

async function laboratory(t: TestContext) {
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  await migrateDatabase(fixture.pool);
  const settings: Settings = {
    origin,
    serviceOrigin,
    secret: randomBytes(32).toString("hex"),
    github,
    connections: [
      campus,
      {
        ...campus,
        id: "other",
        providerId: `oidc:${digest("https://other.test")}`,
        status: "incomplete",
        provider: undefined,
      },
    ],
  };
  const server = createAuthority(fixture.pool, settings);
  const { db } = server;
  const user = await registerUser(server, "member");
  await db
    .insert(account)
    .values({ id: "link", providerId: "github", accountId: "154", userId: user.id });
  const blog = await registerClient(server, user, "reader", "https://blog.test");
  const notes = await registerClient(server, user, "reader", "https://notes.test");
  const rp = await relyingParty(issuer, blog, inProcess(server.handle));
  const read = (id = "github") => readConnectionPolicy(db, settings, id);
  const write = (value: ConnectionPolicy, emergency = false) =>
    db.transaction((tx) => writeConnectionPolicy(tx, settings, value, emergency));
  const update = async (changes: Partial<ConnectionPolicy>, emergency = false) => {
    const result = await write({ ...(await read()), ...changes }, emergency);
    assert.ok(typeof result !== "string", String(result));
    return result;
  };
  async function external() {
    const browser = agent(origin, server.handle);
    const start = await browser.request("/api/v1/identity/github/start", {});
    assert.equal(start.status, 200);
    const state = new URL((await start.json()).location).searchParams.get("state");
    assert.ok(state);
    const callback = new URL("/api/v1/identity/github/callback", origin);
    callback.search = new URLSearchParams({
      state,
      code: "one-time",
      iss: "https://github.com/login/oauth",
    }).toString();
    assert.equal((await browser.visit(callback)).pathname, "/account/overview");
    return browser;
  }
  const access = (method: string, body: object) =>
    server.handle(
      new Request(`${serviceOrigin}/internal/v1/access/${method}`, {
        method: "POST",
        headers: { authorization: `Bearer ${blog.service}`, "content-type": "application/json" },
        body: JSON.stringify(body),
      }),
    );
  const info = (token: string) =>
    server.handle(
      new Request(`${issuer}/oauth2/userinfo`, {
        headers: { authorization: `Bearer ${token}` },
      }),
    );
  return {
    settings,
    server,
    db,
    user,
    blog,
    notes,
    rp,
    read,
    write,
    update,
    external,
    access,
    info,
  };
}

test("new connections start closed, scope intersects app opt-outs and edits cannot replay proofs", async (t) => {
  const { settings, db, blog, notes, read, write, server } = await laboratory(t);
  const list = async (client?: Client) =>
    (await allowedConnections(db, settings, client?.id)).map((c) => c.id);
  assert.deepEqual(await list(), ["github"]);
  assert.equal(await connectionVersion(db, settings, "campus"), undefined);
  assert.equal(await write({ ...(await read("other")), enabled: true }), "invalid_policy");
  assert.equal(await write(await read(), true), "invalid_policy");
  const reserved = { ...settings, connections: [{ ...campus, id: "password" }] };
  const local = await readConnectionPolicy(db, reserved, "password");
  assert.equal(
    await db.transaction((tx) => writeConnectionPolicy(tx, reserved, local, true)),
    "invalid_policy",
  );
  const initial = await read("campus");
  assert.equal(
    await write({ ...initial, enabled: true, clients: ["unregistered"] }),
    "invalid_policy",
  );
  const policy = { ...initial, enabled: true, clients: [blog.id] };
  const results = await Promise.all([write(policy), write(policy)]);
  assert.equal(results.filter((v) => v === "version_conflict").length, 1);
  const first = await connectionVersion(db, settings, "campus", blog.id);
  assert.ok(first);
  assert.deepEqual(await list(blog), ["github", "campus"]);
  assert.deepEqual(await list(notes), ["github"]);
  assert.equal(await connectionVersion(db, settings, "campus", notes.id), undefined);
  const response = await server.handle(
    new Request(`${origin}/api/v1/identity/connections?client_id=${blog.id}`),
  );
  assert.deepEqual(await response.json(), {
    connections: [
      { id: "github", label: "GitHub" },
      { id: "campus", label: "Campus" },
    ],
  });
  await write({ ...(await read("campus")), disabledClients: [blog.id] });
  assert.deepEqual(await list(blog), ["github"]);
  assert.deepEqual(await list(), ["github", "campus"]);
  await write({ ...(await read("campus")), disabledClients: [] });
  assert.notEqual(await connectionVersion(db, settings, "campus", blog.id), first);
  const changed = { ...settings, connections: [{ ...campus, revision: digest("rotated") }] };
  assert.equal(await connectionVersion(db, changed, "campus", blog.id), undefined);
  assert.equal((await readConnectionPolicy(db, changed, "campus")).enabled, false);
});

test("planned shutdown refuses orphaned accounts and counts only usable alternatives", async (t) => {
  const { db, server, settings, user, read, write } = await laboratory(t);
  await db
    .delete(account)
    .where(and(eq(account.userId, user.id), eq(account.providerId, "credential")));
  await db.insert(account).values({
    id: "second",
    userId: user.id,
    providerId: campus.providerId,
    accountId: "same-subject",
  });
  const impact = () => connectionImpact(db, settings, "github");
  assert.deepEqual(await impact(), { bindings: 1, orphans: 1, sessions: 0, unknown: 1 });
  const withMail = await connectionImpact(db, { ...settings, mailer: async () => {} }, "github");
  assert.equal(withMail.orphans, 0);
  const close = { ...(await read()), enabled: false };
  assert.equal(await write(close), "would_orphan");
  assert.equal((await read()).enabled, true);
  assert.equal(typeof (await write({ ...(await read("campus")), enabled: true })), "object");
  assert.equal((await impact()).orphans, 0);
  await db.update(account).set({ accountId: "not-a-github-id" }).where(eq(account.id, "link"));
  assert.equal((await connectionImpact(db, settings, "campus")).orphans, 1);
  await db.update(account).set({ accountId: "154" }).where(eq(account.id, "link"));
  assert.equal(typeof (await write(close)), "object");
  assert.equal(await write({ ...(await read("campus")), enabled: false }), "would_orphan");
  assert.equal(typeof (await write({ ...(await read("campus")), enabled: false }, true)), "object");
  assert.equal((await read("campus")).emergency, true);
  assert.ok(
    (await server.auth.api.getSession({ headers: new Headers({ cookie: user.cookie }) }))?.user,
  );
});

test("legacy sessions require fresh authentication under a restriction, native password and MFA are recorded", async (t) => {
  const { db, server, user, blog, rp, update } = await laboratory(t);
  const legacy = agent(origin, server.handle);
  for (const pair of user.cookie.split("; ")) {
    const split = pair.indexOf("=");
    legacy.jar.set(pair.slice(0, split), pair.slice(split + 1));
  }
  const consent = await legacy.visit((await rp.begin()).url);
  assert.equal(consent.pathname, "/consent");
  await update({ disabledClients: [blog.id] });
  const refused = await legacy.visit((await rp.begin("none")).url);
  assert.equal(refused.searchParams.get("error"), "access_denied");
  // Removing the restriction permits a new request but cannot resurrect a
  // browser step from before the restriction.
  await update({ disabledClients: [] });
  const stale = await legacy.request("/api/v1/interaction", {
    action: "consent",
    flow: consent.searchParams.get("flow"),
    accept: true,
  });
  assert.equal(stale.status, 403);
  assert.equal((await legacy.visit((await rp.begin()).url)).pathname, "/consent");
  await update({ disabledClients: [blog.id] });
  const member = await registerUser(server, "mfa", { totp: true });
  for (const person of [user, member]) {
    const browser = agent(origin, server.handle);
    const first = await rp.begin();
    let step = await browser.submit(await browser.visit(first.url), {
      action: "login",
      email: person.email,
      password: person.password,
    });
    if (person.totp)
      step = await browser.submit(step, { action: "totp", code: person.totp.generate() });
    const callback = await browser.submit(step, { action: "consent", accept: true });
    const { claims } = await rp.redeem(callback, first.checks);
    const [row] = await db
      .select()
      .from(loginSource)
      .where(eq(loginSource.sessionId, String(claims.sid)));
    assert.deepEqual(row, {
      sessionId: claims.sid,
      method: "password",
      accountId: null,
      version: null,
    });
  }
});

test("rotating the upstream configuration prevents SSO even with the same provider and policy", async (t) => {
  const { external, rp, db, settings, blog } = await laboratory(t);
  const browser = await external();
  const [original] = await allowedConnections(db, settings, blog.id);
  assert.ok(original && original.id === "github");
  const before = await connectionVersion(db, settings, original.id, blog.id);
  assert.ok(before);
  settings.connections = [{ ...original, revision: digest("rotated") }];
  const after = await connectionVersion(db, settings, original.id, blog.id);
  assert.ok(after && after !== before);
  const denied = await browser.visit((await rp.begin()).url);
  assert.equal(denied.searchParams.get("error"), "access_denied");
});

test("client restrictions invalidate in-flight consent and code, while permitted SSO still works", async (t) => {
  const { external, db, rp, server, blog, notes, update, settings } = await laboratory(t);
  const browser = await external();
  const consent = await browser.visit((await rp.begin()).url);
  assert.equal(consent.pathname, "/consent");
  await update({ disabledClients: [notes.id] });
  const stale = await browser.request("/api/v1/interaction", {
    action: "consent",
    flow: consent.searchParams.get("flow"),
    accept: true,
  });
  assert.equal(stale.status, 403);
  const second = await rp.begin();
  const code = await browser.submit(await browser.visit(second.url), {
    action: "consent",
    accept: true,
  });
  assert.ok(code.searchParams.has("code"));
  await update({ clients: [blog.id] });
  await assert.rejects(rp.redeem(code, second.checks), { error: "invalid_grant" });
  const other = await relyingParty(issuer, notes, inProcess(server.handle));
  const denied = await browser.visit((await other.begin()).url);
  assert.equal(denied.searchParams.get("error"), "access_denied");
  const fresh = await rp.begin();
  const valid = await rp.redeem(await browser.visit(fresh.url), fresh.checks);
  assert.equal(valid.claims.aud, blog.id);
  assert.equal((await connectionImpact(db, settings, "github")).sessions, 1);
  await db.delete(account).where(eq(account.id, "link"));
  const unlinked = await browser.visit((await rp.begin("none")).url);
  assert.equal(unlinked.searchParams.get("error"), "access_denied");
});

test("planned shutdown preserves granted access, emergency retires only matching grants and both token kinds", async (t) => {
  const { external, db, rp, server, user, blog, access, info, update } = await laboratory(t);
  const browser = await external();
  const first = await rp.begin();
  const callback = await browser.submit(await browser.visit(first.url), {
    action: "consent",
    accept: true,
  });
  const { tokens, claims } = await rp.redeem(callback, first.checks);
  const granted = await access("exchange", { idToken: tokens.id_token });
  assert.equal(granted.status, 201);
  const { accessId } = await granted.json();
  const sid = String(claims.sid);
  await db.insert(oauthRefreshToken).values({
    id: "refresh",
    token: "test-refresh",
    createdAt: new Date(),
    sessionId: sid,
    userId: user.id,
    clientId: blog.id,
    scopes: ["openid"],
    expiresAt: new Date(Date.now() + 300000),
  });
  const other = agent(origin, server.handle);
  const second = await rp.begin("consent");
  const consent = await other.submit(await other.visit(second.url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const local = await rp.redeem(
    await other.submit(consent, { action: "consent", accept: true }),
    second.checks,
  );
  const third = await rp.begin();
  const unused = await rp.redeem(await browser.visit(third.url), third.checks);
  await update({ enabled: false });
  assert.equal((await info(tokens.access_token)).status, 200);
  assert.equal((await access("check", { accessId })).status, 200);
  assert.equal((await access("exchange", { idToken: unused.tokens.id_token })).status, 403);
  assert.equal(
    (await browser.visit((await rp.begin()).url)).searchParams.get("error"),
    "access_denied",
  );
  await update({ enabled: true });
  assert.equal(
    (await browser.visit((await rp.begin()).url)).searchParams.get("error"),
    "access_denied",
  );
  assert.equal((await update({ enabled: false }, true)).emergency, true);
  assert.equal((await info(tokens.access_token)).status, 401);
  assert.equal((await access("check", { accessId })).status, 403);
  assert.equal((await info(local.tokens.access_token)).status, 200);
  assert.equal((await db.select().from(session).where(eq(session.id, sid))).length, 0);
  assert.equal(
    (await db.select().from(loginSource).where(eq(loginSource.sessionId, sid))).length,
    0,
  );
  const [expired] = await db
    .select()
    .from(oauthAccessToken)
    .where(eq(oauthAccessToken.token, digest(tokens.access_token)));
  const [refresh] = await db
    .select()
    .from(oauthRefreshToken)
    .where(eq(oauthRefreshToken.id, "refresh"));
  assert.ok(expired?.revoked && expired.sessionId === null);
  assert.ok(refresh?.revoked && refresh.sessionId === null);
  assert.ok(
    (await db.select().from(pending).where(eq(pending.sessionId, sid))).every(
      (row) => row.state === "revoked",
    ),
  );
  const notices = await access("notices", { action: "claim" });
  assert.deepEqual(
    (await notices.json()).items.map((item: { accessId: string }) => item.accessId),
    [accessId],
  );
  await assert.rejects(
    db.transaction((tx) => recordLoginSource(tx, String(local.claims.sid), "github")),
    /Invalid login source/,
  );
});
