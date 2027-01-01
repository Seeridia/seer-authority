import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import * as oidc from "openid-client";
import { published } from "@/server/access/rules";
import { catalog } from "@/server/admin/catalog";
import { deliverCredentials } from "@/server/admin/delivery";
import { createAuthority } from "@/server/authority";
import { oauthClient } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { authorityAdmin, clientPolicy } from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { readback } from "@/server/ops/readback";
import { registerUser, sessionCookie } from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { agent, inProcess, relyingParty } from "./support/protocol";

const origin = "https://issuer.example.test";
const issuer = `${origin}/api/auth`;
const strict = { purpose: "admin", group: "project-owners", private: true, listed: true };
const ordinary = { purpose: "reader", group: null, private: false, listed: true };

test("An empty instance registers independent clients, enforces the approved policy and issues minimal OIDC grants", async (t) => {
  const db = await testDatabase();
  t.after(() => db.close());
  await migrateDatabase(db.pool);
  const ingress = randomBytes(32).toString("hex");
  const app = createAuthority(db.pool, {
    origin,
    privateIngressKey: ingress,
    secret: randomBytes(32).toString("hex"),
    catalog: catalog(),
  });
  const operator = await registerUser(app, "operator", { totp: true });
  await app.db.insert(authorityAdmin).values({ userId: operator.id });
  const asAdmin = async (actor: typeof operator) => {
    const headers = await privateHeaders(app.auth, actor.id);
    headers.set("origin", origin);
    headers.set("x-seer-private-ingress", ingress);
    headers.set("content-type", "application/json");
    const call = async (path: string, body?: object, version?: number, key = randomUUID()) => {
      const auth = new Headers(headers);
      if (version) auth.set("if-match", `"${version}"`);
      if (body) auth.set("idempotency-key", key);
      return app.handle(
        new Request(`${origin}/api/v1/admin/${path}`, {
          method: version ? (path === "policies" ? "PUT" : "PATCH") : body ? "POST" : "GET",
          headers: auth,
          body: body && JSON.stringify(body),
        }),
      );
    };
    const session = await call("session", { code: actor.totp?.generate() });
    assert.equal(session.status, 200);
    headers.set("cookie", `${headers.get("cookie")}; ${sessionCookie(session.headers)}`);
    headers.set("x-seer-confirm", `recent.${(await session.json()).formContext}`);
    return call;
  };
  const call = await asAdmin(operator);
  assert.deepEqual(await (await call("clients")).json(), { issuer, items: [], catalog: [] });
  const report = () => readback(db.pool, issuer, "overview");
  assert.deepEqual((await report()).clients, []);
  const callback = "https://app.example.test/auth/callback";
  const body = { application: "projects", name: "Projects", redirectUris: [callback] };
  for (const bad of [
    "http://app.example.test/auth/callback",
    "https://*.example.test/callback",
    "https://user@app.example.test/callback",
    "https://app.example.test/a/../callback",
    "https://app.example.test/%2f",
    "https://app.example.test//auth",
    "https://app.example.test:443/callback",
    `${callback} `,
    `${callback}?`,
    `${callback}#`,
    `${callback}?x=1`,
    `${callback}#fragment`,
  ]) {
    assert.equal((await call("clients", { ...body, redirectUris: [bad] })).status, 400, bad);
  }
  for (const invalid of [
    { application: "../projects" },
    { environment: "production/dev" },
    { redirectUris: [callback, "https://other.example.test/auth/callback"] },
    { scopes: ["email"] },
    { scopes: ["openid", "groups"] },
    { scopes: ["openid", "openid"] },
    { scopes: ["openid", "offline_access"] },
    { skipConsent: true },
    { requirePKCE: false },
    { policy: strict },
    { policy: { ...strict, group: null } },
    { policy: { ...ordinary, group: strict.group } },
    { policy: { ...strict, requiresMfa: false } },
  ])
    assert.equal((await call("clients", { ...body, ...invalid })).status, 400);
  assert.equal((await call("groups", { key: strict.group, name: "Owners" })).status, 201);
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-registration-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const register = async (input: object, expected: string[]) => {
    const created = await call("clients", input);
    assert.equal(created.status, 201);
    const { clientId: id, operationId, enabled } = await created.json();
    assert.equal(enabled, false);
    const path = `clients/${id}`;
    const before = await (await call(path)).json();
    assert.equal(before.managed, true);
    assert.equal(before.canEnable, false);
    assert.ok(Date.parse(before.approvalExpiresAt) > Date.now());
    assert.equal(before.credentialIssue, undefined);
    assert.equal(before.protocol, undefined);
    assert.deepEqual(before.scopes, expected);
    assert.equal(before.registration, undefined);
    assert.equal((await call(path, { enabled: true }, 1)).status, 409);
    const file = join(dir, `${operationId}.json`);
    assert.equal(await deliverCredentials(app.db, operationId, file, "issue"), "delivered");
    const credentials = JSON.parse(await readFile(file, "utf8"));
    assert.equal(credentials.clientId, id);
    assert.equal((await (await call(path)).json()).canEnable, true);
    assert.equal((await call(path, { enabled: true }, 2)).status, 200);
    return {
      id,
      path,
      secret: credentials.clientSecret,
      service: credentials.serviceToken,
      callback: before.redirectUris[0],
      purpose: before.purpose,
      group: before.group,
      scope: expected.join(" "),
      name: before.name,
      origin: new URL(before.redirectUris[0]).origin,
    };
  };
  const primary = await register(body, ["openid"]);
  const preview = await register(
    {
      ...body,
      environment: "staging",
      redirectUris: ["https://preview.example.test/auth/callback"],
      policy: ordinary,
      scopes: ["openid", "profile"],
    },
    ["openid", "profile"],
  );
  const management = await register(
    {
      ...body,
      name: "Workspace",
      redirectUris: ["https://studio.example.test/auth/callback"],
      policy: strict,
      scopes: ["openid", "groups"],
    },
    ["openid", "groups"],
  );
  assert.equal(new Set([primary.id, preview.id, management.id]).size, 3);
  assert.equal(
    (await call("clients", { ...body, application: "other", environment: "dev" })).status,
    409,
  );
  const listing = await (await call("clients")).json();
  assert.equal(listing.items.length, 3);
  const ready = await report();
  assert.deepEqual(
    ready.clients.map((row) => row.environment),
    ["production", "production", "staging"],
  );
  assert.ok(ready.clients.every((row) => row.active && row.configured));
  for (const client of [primary, preview, management]) {
    assert.ok(!JSON.stringify(listing).includes(client.secret));
    assert.ok(!JSON.stringify(ready).includes(client.id));
    assert.ok(!JSON.stringify(ready).includes(client.callback));
    assert.ok(!JSON.stringify(ready).includes(client.service));
  }
  for (const policy of [ordinary, { ...strict, private: false }, { ...strict, group: "unknown" }])
    assert.equal((await call(management.path, { policy, scopes: ["openid"] }, 3)).status, 400);
  assert.equal((await call(primary.path, { application: "other" }, 3)).status, 400);
  assert.equal((await call(primary.path, { environment: "staging" }, 3)).status, 400);
  assert.equal((await call(primary.path, { redirectUris: [preview.callback] }, 3)).status, 409);
  const restricted = await relyingParty(issuer, management, inProcess(app.handle));
  const adminFlow = await restricted.begin();
  assert.equal((await app.handle(new Request(adminFlow.url))).status, 400);
  const inNetwork = (url: URL) =>
    app.handle(new Request(url, { headers: { "x-seer-private-ingress": ingress } }));
  assert.equal((await inNetwork(adminFlow.url)).status, 302);
  const visitor = await registerUser(app, "visitor");
  const reader = await relyingParty(issuer, primary, inProcess(app.handle));
  // Add two registered reader environments to default access. The admin
  // environment remains closed even if the reader grants later change.
  const { book, version } = await published(app.db);
  for (const binding of book.apps) {
    assert.equal(binding.fallback, false);
    if (binding.clientId === primary.id || binding.clientId === preview.id) binding.fallback = true;
  }
  const publisher = await registerUser(app, "publisher", { totp: true });
  await app.db.insert(authorityAdmin).values({ userId: publisher.id });
  const rpc = await asAdmin(publisher);
  const { testVersion } = await (await rpc("policies")).json();
  const publishKey = randomUUID();
  const publish = () => rpc("policies", { book, testVersion }, version, publishKey);
  const draft = await publish();
  assert.equal(draft.status, 403);
  const verification = await draft.json();
  assert.equal(verification.code, "step_up_required");
  assert.equal(
    (
      await rpc("step-up/verify", {
        challenge: verification.challenge,
        code: publisher.totp?.generate({ timestamp: Date.now() + 30000 }),
      })
    ).status,
    204,
  );
  assert.equal((await publish()).status, 200);
  assert.equal((await publish()).status, 200);
  const browser = agent(origin, app.handle);
  const { url, checks } = await reader.begin();
  for (const [key, value] of [
    ["scope", "openid email"],
    ["scope", "openid groups"],
    ["redirect_uri", preview.callback],
    ["redirect_uri", `${callback} `],
    ["policy", "reader"],
  ] as const) {
    const forged = new URL(url);
    forged.searchParams.set(key, value);
    assert.equal((await app.handle(new Request(forged))).status, 400);
  }
  const consent = await browser.submit(await browser.visit(url), {
    action: "login",
    email: visitor.email,
    password: visitor.password,
  });
  assert.equal(consent.pathname, "/consent");
  const result = await browser.submit(consent, { action: "consent", accept: true });
  const tokens = await oidc.authorizationCodeGrant(reader.config, result, checks);
  assert.equal(tokens.claims()?.sub, visitor.id);
  assert.equal(tokens.scope, "openid");
  const claims = await oidc.fetchUserInfo(reader.config, tokens.access_token, visitor.id);
  assert.deepEqual(Object.keys(claims), ["sub"]);
  const shortcuts = async () => (await (await browser.request("/api/v1/me/apps")).json()).items;
  assert.deepEqual(
    (await shortcuts()).map((item: { id: string }) => item.id),
    [preview.id],
  );

  // Tightening an existing client is bound to a new verification, revokes
  // the old grant and does not change the other environment.
  const key = randomUUID();
  const tighten = () => call(primary.path, { policy: strict }, 4, key);
  const pending = await tighten();
  assert.equal(pending.status, 403);
  const challenge = await pending.json();
  assert.equal(challenge.code, "step_up_required");
  assert.equal(
    (
      await call("step-up/verify", {
        challenge: challenge.challenge,
        code: operator.totp?.generate({ timestamp: Date.now() + 30000 }),
      })
    ).status,
    204,
  );
  assert.equal((await tighten()).status, 200);
  const changed = (await published(app.db)).book;
  const binding = changed.apps.find((a) => a.clientId === primary.id);
  assert.ok(binding?.mfa && binding.privateNetwork && !binding.fallback && binding.minutes <= 30);
  assert.equal(changed.apps.find((a) => a.clientId === preview.id)?.fallback, true);

  assert.equal((await app.handle(new Request(url))).status, 400);
  assert.equal(
    (
      await app.handle(
        new Request(`${issuer}/oauth2/userinfo`, {
          headers: { authorization: `Bearer ${tokens.access_token}` },
        }),
      )
    ).status,
    401,
  );
  assert.equal((await call(primary.path, { policy: ordinary }, 5)).status, 400);
  assert.equal((await (await call(preview.path)).json()).version, 4);
  assert.equal((await call(primary.path, { enabled: false }, 5)).status, 200);
  assert.equal((await report()).clients.filter((row) => row.active).length, 2);

  // A strict client also needs a current credential for the online check.
  await db.pool.query("UPDATE service_binding SET disabled=true WHERE client_id=$1", [
    management.id,
  ]);
  assert.equal((await inNetwork((await restricted.begin()).url)).status, 400);
  const simulation = await (await rpc("policies")).json();
  assert.equal(
    simulation.apps.find((a: { id: string }) => a.id === management.id).unavailable,
    "应用的服务凭据已过期或不可用",
  );
  const unavailable = await (await call(management.path)).json();
  assert.equal(unavailable.canEnable, false);
  assert.equal(unavailable.credentialIssue, "service_unavailable");
  assert.equal((await report()).clients.filter((row) => row.active).length, 1);
  assert.equal((await call(management.path, { enabled: false }, 3)).status, 200);
  assert.equal((await call(management.path, { enabled: true }, 4)).status, 400);

  // Drift outside a reviewed edit must fail closed at every public boundary.
  await db.pool.query(
    "update oauth_client set scopes=ARRAY['openid','profile','email'] where client_id=$1",
    [preview.id],
  );
  const drift = await relyingParty(issuer, preview, inProcess(app.handle));
  assert.equal((await app.handle(new Request((await drift.begin()).url))).status, 400);
  assert.deepEqual(await shortcuts(), []);
  assert.equal(
    (await report()).clients.find((c) => c.environment === "staging")?.configured,
    false,
  );
  assert.equal((await call(preview.path, { enabled: false }, 4)).status, 200);

  // An external registration has no Authority hand-off to recover.
  const clientId = "external-reader";
  await app.db.insert(oauthClient).values({
    id: randomUUID(),
    clientId,
    redirectUris: ["https://external.example.test/callback"],
  });
  await app.db.insert(clientPolicy).values({ clientId, purpose: "reader" });
  const external = await (await call(`clients/${clientId}`)).json();
  assert.equal(external.delivery, "external");
  assert.equal(external.credentialIssue, undefined);
});
