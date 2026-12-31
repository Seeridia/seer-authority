import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import * as oidc from "openid-client";
import { record } from "@/server/admin/audit";
import { approvedClient, catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { account, oauthConsent, user, verification } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { browserStep } from "@/server/db/schema";
import { placeholderEmail } from "@/server/identity/address";
import { privateHeaders } from "@/server/identity/private-session";
import { deployLabClients, registerClient, registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { agent, inProcess, relyingParty } from "./support/protocol";

const origin = "https://accounts.test";
let db: Awaited<ReturnType<typeof testDatabase>>;
let server: ReturnType<typeof createAuthority>;
before(async () => {
  db = await testDatabase();
  await migrateDatabase(db.pool);
  server = createAuthority(db.pool, { origin, secret: randomBytes(32).toString("hex") });
});
after(async () => db?.close());

function me(cookie: string, path: string, patch?: { version: string; username: string }) {
  return server.handle(
    new Request(`${origin}/api/v1/me/${path}`, {
      method: patch ? "PATCH" : "GET",
      headers: {
        origin,
        cookie,
        ...(patch ? { "content-type": "application/json", "if-match": `"${patch.version}"` } : {}),
      },
      body: patch ? JSON.stringify({ username: patch.username }) : undefined,
    }),
  );
}

test("Profile changes are session-bound and concurrent username claims are unique", async () => {
  const users = await Promise.all(["gina", "tom"].map((name) => registerUser(server, name)));
  const profiles = await Promise.all(
    users.map((m) => me(m.cookie, "profile").then((r) => r.json())),
  );
  assert.equal(profiles[0].password, true);
  assert.equal(profiles[0].github, false);
  assert.equal(profiles[0].passkeys, 0);
  assert.equal(profiles[0].confirmed, true);
  assert.equal(
    (
      await me(users[1]?.cookie ?? "", "profile", {
        username: "gina",
        version: profiles[0].version,
      })
    ).status,
    412,
  );
  const edits = await Promise.all(
    users.map((m, i) =>
      me(m.cookie, "profile", { username: "SunLight", version: profiles[i].version }),
    ),
  );
  assert.deepEqual(edits.map((r) => r.status).sort(), [200, 409]);
  const success = edits.findIndex((r) => r.ok);
  const claimed = edits[success];
  assert.ok(claimed);
  assert.equal((await claimed.json()).username, "sunlight");
  assert.equal(
    (
      await me(users[success]?.cookie ?? "", "profile", {
        username: "replacement",
        version: profiles[success].version,
      })
    ).status,
    412,
  );
});

test("Personal history is account-scoped, paginated and contains neither raw reasons nor private events", async () => {
  const a = await registerUser(server, "read_history");
  const b = await registerUser(server, "other_history");
  for (let i = 0; i < 21; i++)
    await record(server.db, {
      action: "login",
      decision: "allowed",
      actor: a.id,
      resource: "github",
      reason: "do-not-project",
    });
  await record(server.db, {
    action: "login",
    decision: "denied",
    target: a.id,
    resource: "password",
    reason: "do-not-project",
  });
  await record(server.db, {
    action: "admin.login",
    decision: "allowed",
    actor: a.id,
    reason: "do-not-project",
  });
  const page = await me(a.cookie, "activity?method=github").then((r) => r.json());
  assert.equal(page.items.length, 20);
  assert.ok(page.next);
  assert.doesNotMatch(JSON.stringify(page), /do-not-project|requestId|target|actor/);
  const rest = await me(a.cookie, `activity?method=github&before=${page.next}`).then((r) =>
    r.json(),
  );
  assert.equal(rest.items.length, 1);
  assert.equal(rest.next, null);
  assert.equal(new Set([...page.items, ...rest.items].map((item) => item.id)).size, 21);
  assert.equal((await me(b.cookie, `activity?before=${page.next}`)).status, 400);
  assert.deepEqual(await me(b.cookie, "activity").then((r) => r.json()), { items: [], next: null });
  const failed = await me(a.cookie, "activity?result=denied").then((r) => r.json());
  assert.equal(failed.items.length, 1);
  assert.equal(failed.items[0].method, "password");
  assert.equal((await me(a.cookie, "activity?method=github&method=passkey")).status, 400);
  assert.equal((await me(a.cookie, "activity?actor=bogus")).status, 400);
  assert.equal((await me("", "activity")).status, 401);
});

test("A GitHub-only identity has a subject and no synthetic email in the portal, ID token or UserInfo", async () => {
  const owner = await registerUser(server, "owner");
  const person = await registerUser(server, "new_reader");
  await server.db
    .update(user)
    .set({ email: placeholderEmail(person.id), emailVerified: false, username: "new_reader" })
    .where(eq(user.id, person.id));
  await server.db.delete(account).where(eq(account.userId, person.id));
  await server.db
    .insert(account)
    .values({ id: randomUUID(), providerId: "github", accountId: "27181", userId: person.id });
  const p = await me(person.cookie, "profile").then((r) => r.json());
  assert.equal(p.email, "");
  assert.equal(p.password, false);
  assert.equal(p.github, true);
  assert.equal(p.confirmed, false);
  assert.equal(p.recentGithub, false);
  assert.doesNotMatch(JSON.stringify(p), /\.invalid/);
  const client = await registerClient(server, owner, "reader", "https://blog.example.org");
  const rp = await relyingParty(`${origin}/api/auth`, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  for (const pair of person.cookie.split("; "))
    browser.jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
  const { url, checks } = await rp.begin();
  const consent = await browser.visit(url);
  assert.equal(consent.pathname, "/consent");
  const returned = await browser.submit(consent, { action: "consent", accept: true });
  const tokens = await oidc.authorizationCodeGrant(rp.config, returned, checks);
  assert.equal(tokens.claims()?.sub, person.id);
  assert.doesNotMatch(JSON.stringify(tokens.claims()), /\.invalid/);
  const profile = await oidc.fetchUserInfo(rp.config, tokens.access_token, person.id);
  assert.equal(profile.sub, person.id);
  assert.equal(profile.preferred_username, "new_reader");
  assert.equal(profile.email, undefined);
  assert.equal(profile.email_verified, undefined);
  assert.doesNotMatch(JSON.stringify(profile), /\.invalid/);
});

test("Switching a consent request binds a fresh identity, keeps state and invalidates the old tab", async () => {
  const first = await registerUser(server, "switch_user");
  const second = await registerUser(server, "switch_other");
  const app = await registerClient(server, first, "reader", "https://picker.example.org");
  const browser = agent(origin, server.handle);
  const rp = await relyingParty(`${origin}/api/auth`, app, inProcess(server.handle));
  await browser.request("/api/v1/identity/sign-in", {
    identifier: first.email,
    password: first.password,
  });
  const { url, checks } = await rp.begin("select_account");
  const old = await browser.visit(url);
  assert.equal(old.pathname, "/consent");
  const [stepRow] = await server.db
    .select()
    .from(browserStep)
    .where(eq(browserStep.id, old.searchParams.get("flow") ?? ""));
  assert.ok(
    stepRow && stepRow.expiresAt.getTime() - Date.now() > 540_000,
    "allow enough time to choose a different account",
  );
  const oldCookie = new Map(browser.jar);
  const signIn = await browser.submit(old, { action: "switch" });
  assert.equal(signIn.pathname, "/sign-in");
  assert.notEqual(signIn.search, old.search);
  const stale = agent(origin, server.handle);
  for (const [key, value] of oldCookie) stale.jar.set(key, value);
  assert.equal(
    (
      await stale.request("/api/v1/interaction", {
        flow: old.searchParams.get("flow"),
        action: "consent",
        accept: true,
      })
    ).status,
    403,
  );
  const consent = await browser.submit(signIn, {
    action: "login",
    email: second.email,
    password: second.password,
  });
  assert.equal(consent.pathname, "/consent");
  const returned = await browser.submit(consent, { action: "consent", accept: true });
  const codes = await server.db.select().from(verification);
  const code = codes.find(
    (row) => row.value.includes(checks.expectedNonce) && row.value.includes("authorization_code"),
  );
  assert.ok(code);
  assert.ok(
    code.expiresAt.getTime() - code.createdAt.getTime() <= 60_000,
    "the longer interactive step cannot extend a code",
  );
  const result = await rp.redeem(returned, checks);
  assert.equal(result.claims.sub, second.id);
  const events = await browser.request("/api/v1/me/activity").then((r) => r.json());
  assert.ok(events.items.some((entry: { action: string }) => entry.action === "consent.allow"));
});

function labManifest(read: string, admin: string) {
  return JSON.stringify({
    blog: [read],
    studio: {
      name: "Studio",
      purpose: "admin",
      group: "editors",
      private: true,
      listed: true,
      scopes: ["openid", "profile", "email"],
      callbacks: [admin],
    },
  });
}

test("Portal shortcuts use only the member’s recent consent and recheck private access", async () => {
  const reader = "https://stories.example.test";
  const studio = "https://write.example.test";
  const ingress = randomBytes(32).toString("hex");
  const app = createAuthority(db.pool, {
    origin,
    privateIngressKey: ingress,
    secret: randomBytes(32).toString("hex"),
    catalog: catalog(labManifest(`${reader}/callback`, `${studio}/callback`)),
  });
  const admin = await registerUser(app, "studioeditor", {
    totp: true,
    group: "editors",
  });
  const guest = await registerUser(app, "studioguest");
  const blog = await registerClient(app, guest, "reader", reader);
  const manage = await registerClient(app, guest, "admin", studio);
  await deployLabClients(app, { blog, studio: manage });
  const cookie = (await privateHeaders(app.auth, admin.id)).get("cookie");
  assert.ok(cookie);
  async function shortcuts(member: string, privateNetwork = true) {
    const response = await app.handle(
      new Request(`${origin}/api/v1/me/apps`, {
        headers: {
          origin,
          cookie: member,
          ...(privateNetwork && { "x-seer-private-ingress": ingress }),
        },
      }),
    );
    assert.equal(response.status, 200);
    const data = await response.json();
    if (!privateNetwork) {
      const restricted = data.items.find((item: { id: string }) => item.id === manage.id);
      assert.equal(restricted.status, "private");
      assert.equal(restricted.entry, null);
      assert.equal(restricted.proofRequired, true);
      assert.equal(JSON.stringify(restricted).includes(studio), false);
    }
    return data.items
      .filter((item: { entry: string | null }) => item.entry)
      .map((item: { entry: string }) => item.entry);
  }
  const allow = (userId: string, clientId: string, time: number) =>
    app.db.insert(oauthConsent).values({
      id: randomUUID(),
      userId,
      clientId,
      scopes: ["openid", "profile"],
      createdAt: new Date(time),
      updatedAt: new Date(time),
    });
  const now = Date.now();
  await allow(admin.id, blog.id, now - 2000);
  await allow(admin.id, manage.id, now - 1000);
  await allow(guest.id, blog.id, now);
  assert.deepEqual(await shortcuts(cookie), [`${studio}/`, `${reader}/`]);
  assert.deepEqual(await shortcuts(cookie, false), [`${reader}/`]);
  assert.deepEqual(await shortcuts(guest.cookie), [`${reader}/`]);
  const preferences = async (member: string) =>
    app
      .handle(new Request(`${origin}/api/v1/me/profile`, { headers: { origin, cookie: member } }))
      .then((r) => r.json());
  const star = async (member: string, context: string) =>
    app.handle(
      new Request(`${origin}/api/v1/me/apps`, {
        method: "PATCH",
        headers: {
          cookie: member,
          origin,
          "content-type": "application/json",
          "if-match": `"${context}"`,
        },
        body: JSON.stringify({ clientId: manage.id, favorite: true }),
      }),
    );
  const context = (await preferences(cookie)).context;
  assert.equal((await star(guest.cookie, context)).status, 412);
  assert.equal((await star(guest.cookie, (await preferences(guest.cookie)).context)).status, 404);
  assert.equal((await star(cookie, context)).status, 200);
  const list = await app
    .handle(new Request(`${origin}/api/v1/me/apps`, { headers: { origin, cookie } }))
    .then((r) => r.json());
  assert.equal(list.items[0].favorite, true);
  assert.equal(list.items[0].lastUsedAt, null, "consent is not a login");
  await app.setMembership(admin.id, "editors", false);
  assert.equal((await star(cookie, context)).status, 404);
  assert.deepEqual(await shortcuts(cookie), [`${reader}/`]);
});

test("Manifest clients require distinct, explicitly approved callbacks", () => {
  const read = "https://blog.example.org/auth/callback";
  const admin = "https://edit.example.org/auth/callback";
  const scopes = ["openid", "profile", "email"];
  const plain = catalog();
  assert.equal(plain.blog, undefined);
  assert.equal(plain.studio, undefined);
  assert.equal(approvedClient(plain, "blog", [read], scopes), undefined);
  const apps = catalog(labManifest(read, admin));
  const reader = approvedClient(apps, "blog", [read], scopes);
  assert.ok(reader && reader.group === null && !reader.private && reader.purpose === "reader");
  const manager = approvedClient(apps, "studio", [admin], scopes);
  assert.ok(manager?.private && manager.group === "editors" && manager.purpose === "admin");
  assert.equal(approvedClient(apps, "blog", [admin], scopes), undefined);
  assert.equal(approvedClient(apps, "studio", [read], scopes), undefined);
  assert.throws(() => catalog(labManifest(read, read)));
  for (const invalid of [
    { ...manager, group: null },
    { ...manager, purpose: "reader" },
    { ...manager, callbacks: [admin, admin] },
    { ...manager, callbacks: [`${admin}?state=abc`] },
    { ...reader, scopes: ["openid", "groups"] },
    { ...reader, scopes: ["openid", "profile", "profile"] },
  ])
    assert.throws(() => catalog(JSON.stringify({ application: invalid })));
  assert.deepEqual(plain, {});
  assert.deepEqual(Object.keys(apps).sort(), ["blog", "studio"]);
});

test("Site login methods are UI choices only, mutually exclusive with silent and account selection prompts", async () => {
  const owner = await registerUser(server, "embed_owner");
  const client = await registerClient(server, owner, "reader", "https://site.example.org");
  const rp = await relyingParty(`${origin}/api/auth`, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  for (const hint of [
    "seer_method=github&seer_method=github",
    "seer_method=github&prompt=none",
    "seer_method=github&prompt=select_account",
    "seer_method=passkey&prompt=consent",
    "seer_method=password",
    "seer_method=",
    "seer_method=github&prompt=login&prompt=login",
    "seer_method=passkey&account=unknown",
  ]) {
    const { url } = await rp.begin();
    const invalid = await browser.request(new URL(`${url}&${hint}`));
    assert.equal(invalid.status, 400, hint);
    assert.equal(invalid.headers.get("location"), null);
    assert.equal(invalid.headers.get("set-cookie"), null);
  }
  await browser.request("/api/v1/identity/sign-in", {
    identifier: owner.email,
    password: owner.password,
  });
  for (const method of ["github", "google", "qq", "unknown", "https://example.test"]) {
    const { url } = await rp.begin();
    url.searchParams.set("seer_method", method);
    assert.equal((await browser.request(url)).status, 400);
  }
  for (const method of ["passkey"]) {
    const { url, checks } = await rp.begin();
    url.searchParams.set("seer_method", method);
    const signIn = await browser.visit(url);
    assert.equal(signIn.pathname, "/sign-in");
    assert.equal(signIn.searchParams.has("seer_method"), false);
    const denied = await browser.submit(signIn, { action: "cancel" });
    assert.equal(denied.origin, "https://site.example.org");
    assert.equal(denied.searchParams.get("error"), "access_denied");
    assert.equal(denied.searchParams.get("state"), checks.expectedState);
    assert.equal(denied.searchParams.get("iss"), `${origin}/api/auth`);
    assert.equal(denied.searchParams.has("code"), false);
    const duplicate = await browser.request("/api/v1/interaction", {
      action: "cancel",
      flow: signIn.searchParams.get("flow"),
    });
    assert.equal(duplicate.status, 403);
  }
});
