import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type TestContext, test } from "node:test";
import { published } from "@/server/access/rules";
import { catalog, registeredPolicy, registrationHash } from "@/server/admin/catalog";
import { deliverCredentials } from "@/server/admin/delivery";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { authorityAdmin } from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { registerUser, sessionCookie } from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { agent, inProcess, relyingParty } from "./support/protocol";

const origin = "https://issuer.example.test";
const site = "https://studio.example.test";
const preset = {
  name: "Studio",
  callbacks: [`${site}/callback`, `${site}/other`] as const,
  purpose: "admin" as const,
  group: "editors",
  private: true,
  listed: true,
  scopes: ["openid", "email", "profile", "groups"],
  entryPath: "/auth/login",
};
const manifest = JSON.stringify({ studio: preset });
const ordinary = { purpose: "reader" as const, group: null, private: false, listed: true };
const custom = {
  application: "project",
  name: "Project",
  redirectUris: ["https://project.example.test/callback"],
  scopes: ["openid", "profile"],
};

// Node runs each test file in its own process. No deployment configuration is used.
process.env.SEER_REGISTRATION_MODE = "restricted";
process.env.SEER_ALLOWED_CALLBACKS = manifest;

test("Restricted registration requires a complete manifest and safe portal paths", () => {
  process.env.SEER_REGISTRATION_MODE = "restrict";
  try {
    assert.throws(() => catalog(manifest), /Unknown registration mode/);
  } finally {
    process.env.SEER_REGISTRATION_MODE = "restricted";
  }
  for (const value of [undefined, "", "{}", JSON.stringify({ studio: preset.callbacks })])
    assert.throws(() => catalog(value));
  const apps = catalog(manifest);
  assert.equal(apps.studio?.entryPath, "/auth/login");
  for (const entryPath of [
    "",
    "login",
    "//other.example.test",
    "https://other.example.test/login",
    "/\\other",
    "/a//b",
    "/a/../b",
    "/.",
    "/%2e%2e",
    "/%2f",
    "/auth?next=x",
    "/login#",
    "/\nlogin",
    "/*",
  ])
    assert.throws(() => catalog(JSON.stringify({ studio: { ...preset, entryPath } })), entryPath);
  const row = { ...custom, ...ordinary, id: "client", environment: "production" };
  const approved = { ...row, registration: registrationHash(row) };
  assert.deepEqual(registeredPolicy(apps, approved), ordinary);
  assert.equal(registeredPolicy({}, approved), undefined);
  for (const change of [
    { id: "other" },
    { scopes: ["openid"] },
    { registration: null },
    { registration: "stale" },
    { redirectUris: [preset.callbacks[1]] },
  ])
    assert.equal(registeredPolicy(apps, { ...approved, ...change }), undefined);
  for (const change of [
    { environment: "staging" },
    { private: true },
    { listed: false },
    { purpose: "admin" as const, group: "editors" },
    { application: "studio" },
    { redirectUris: [preset.callbacks[0]] },
  ]) {
    const changed = { ...row, ...change };
    assert.equal(
      registeredPolicy(apps, { ...changed, registration: registrationHash(changed) }),
      undefined,
    );
  }
});

async function setup(t: TestContext) {
  const db = await testDatabase();
  t.after(() => db.close());
  await migrateDatabase(db.pool);
  const ingress = randomBytes(32).toString("hex");
  const app = createAuthority(db.pool, {
    origin,
    secret: randomBytes(32).toString("hex"),
    privateIngressKey: ingress,
    catalog: catalog(manifest),
  });
  const operator = await registerUser(app, "operator", { totp: true });
  await app.db.insert(authorityAdmin).values({ userId: operator.id });
  const headers = await privateHeaders(app.auth, operator.id);
  headers.set("origin", origin);
  headers.set("x-seer-private-ingress", ingress);
  function request(base: string, access: Headers) {
    return (path: string, body?: object, version?: number, key = randomUUID()) => {
      const auth = new Headers(access);
      const rotate = path.endsWith("/rotate-secret");
      if (body) auth.set("content-type", "application/json");
      if (body || rotate) auth.set("idempotency-key", key);
      if (version) auth.set("if-match", '"' + version + '"');
      return app.handle(
        new Request(origin + base + path, {
          method: rotate
            ? "POST"
            : version
              ? path === "policies"
                ? "PUT"
                : "PATCH"
              : body
                ? "POST"
                : "GET",
          headers: auth,
          body: body && JSON.stringify(body),
        }),
      );
    };
  }
  const call = request("/api/v1/admin/", headers);
  const session = await call("session", { code: operator.totp?.generate() });
  assert.equal(session.status, 200);
  headers.set("cookie", [headers.get("cookie"), sessionCookie(session.headers)].join("; "));
  headers.set("x-seer-confirm", "recent." + (await session.json()).formContext);
  async function verify(path: string, body: object, version?: number) {
    const key = randomUUID();
    const submit = () => call(path, body, version, key);
    const first = await submit();
    assert.equal(first.status, 403);
    const proof = await first.json();
    assert.equal(proof.code, "step_up_required");
    // Simulate successive authenticator steps in this disposable database.
    await db.pool.query(
      "DELETE FROM factor_counter WHERE factor_id IN (SELECT id FROM two_factor WHERE user_id=$1)",
      [operator.id],
    );
    const result = await call("step-up/verify", {
      challenge: proof.challenge,
      code: operator.totp?.generate(),
    });
    assert.equal(result.status, 204);
    const verified = await submit();
    assert.ok(verified.ok);
    return verified.json();
  }
  const token = await verify("tokens", {
    config: {
      name: "Registrar",
      apps: null,
      networks: [],
      scopes: ["apps:read", "apps:write", "apps:rotate"],
      mode: "automatic",
    },
    expiresAt: new Date(Date.now() + 86400_000).toISOString(),
  });
  const bearer = new Headers({ authorization: "Bearer " + token.secret });
  const api = request("/api/management/v1/", bearer);
  assert.equal((await api("apps")).status, 404);
  bearer.set("x-seer-private-ingress", ingress);
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-restricted-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const deliver = async (id: string) => {
    const file = join(dir, randomUUID());
    assert.equal(await deliverCredentials(app.db, id, file, "issue"), "delivered");
    return JSON.parse(await readFile(file, "utf8"));
  };
  return { db, app, ingress, api, call, verify, deliver, tokenId: token.token.id };
}

test("Restricted custom registration requires a fresh console proof and exact approval", async (t) => {
  const { app, db, call, api, verify, deliver } = await setup(t);
  const snapshot = await (await call("clients")).json();
  assert.deepEqual(snapshot.registrationLimits, { environment: "production", policy: ordinary });
  assert.equal((await api("apps?preview=true", custom)).status, 400);
  assert.equal((await api("apps", custom)).status, 400);
  for (const input of [
    { environment: "dev" },
    { iconPixels: Buffer.alloc(4096).toString("base64") },
    { policy: ordinary },
    { scopes: ["openid", "groups"] },
    { redirectUris: [preset.callbacks[1]] },
    { application: "studio" },
    { entryPath: "/login" },
  ])
    assert.equal((await call("clients", { ...custom, ...input })).status, 400);

  const created = await verify("clients", custom);
  const { clientId, operationId } = created;
  assert.equal(created.enabled, false);
  assert.equal(created.delivery, "pending");
  const path = "clients/" + clientId;
  const remote = "apps/" + clientId;
  const { book } = await published(app.db);
  assert.equal(book.apps[0]?.fallback, false);
  assert.deepEqual(book.apps[0]?.order, []);
  assert.equal((await call("clients", { ...custom, redirectUris: [site + "/new"] })).status, 409);
  assert.equal((await call("clients", { ...custom, application: "other" })).status, 409);
  assert.equal((await api(remote, { enabled: true }, 1)).status, 409);

  const {
    rows: [row],
  } = await db.pool.query("SELECT registration FROM client_policy WHERE client_id=$1", [clientId]);
  assert.equal(
    row.registration,
    registrationHash({ ...custom, ...ordinary, environment: "production", id: clientId }),
  );
  await db.pool.query("UPDATE oauth_client SET scopes=ARRAY['openid'] WHERE client_id=$1", [
    clientId,
  ]);
  await assert.rejects(deliver(operationId), /Approval invalidated/);
  await db.pool.query("UPDATE oauth_client SET scopes=$2 WHERE client_id=$1", [
    clientId,
    custom.scopes,
  ]);
  await deliver(operationId);
  assert.equal((await api(remote, { enabled: true }, 2)).status, 200);
  const changed = { redirectUris: [site + "/new"], scopes: ["openid"] };
  for (const input of [
    changed,
    { scopes: custom.scopes },
    { redirectUris: custom.redirectUris },
    { policy: ordinary },
  ])
    assert.equal((await api(remote, input, 3)).status, 400);
  assert.equal((await call(path, { policy: { ...ordinary, listed: false } }, 3)).status, 400);
  assert.equal((await call(path, { scopes: ["openid", "groups"] }, 3)).status, 400);
  assert.equal((await call(path, { redirectUris: [preset.callbacks[0]] }, 3)).status, 400);
  const updated = await verify(path, changed, 3);
  assert.equal(updated.version, 4);
  assert.equal((await api(remote, { name: "Updated" }, 4)).status, 200);
  const current = await (await api(remote)).json();
  assert.equal(current.purpose, "reader");
  assert.equal(current.environment, "production");
  assert.equal(current.listed, true);
  assert.deepEqual(current.redirectUris, changed.redirectUris);
  assert.deepEqual(current.scopes, changed.scopes);
  assert.equal("registration" in current, false);
  await db.pool.query("UPDATE oauth_client SET scopes=$2 WHERE client_id=$1", [
    clientId,
    custom.scopes,
  ]);
  assert.equal((await (await call(path)).json()).configured, false);
  assert.equal((await call(path, changed, 5)).status, 400);
  assert.equal((await api(remote, { enabled: false }, 5)).status, 200);
  assert.equal((await api(remote, { enabled: true }, 6)).status, 400);
});

test("Restricted presets preserve the group, private network, MFA, service binding and portal entry", async (t) => {
  const { app, db, ingress, call, api, verify, deliver, tokenId } = await setup(t);
  const input = {
    name: preset.name,
    application: "studio",
    redirectUris: [preset.callbacks[0]],
    scopes: preset.scopes,
  };
  assert.equal((await api("apps", input)).status, 400, "group must exist");
  assert.equal((await call("groups", { key: preset.group, name: "Editors" })).status, 201);
  assert.equal((await call("groups", { key: "authors", name: "Authors" })).status, 201);
  for (const change of [
    { environment: "dev" },
    { redirectUris: custom.redirectUris },
    { scopes: ["openid"] },
    { policy: ordinary },
    { policy: { ...ordinary, purpose: "admin", group: "authors" } },
  ])
    assert.equal((await api("apps", { ...input, ...change })).status, 400);
  const preview = await api("apps?preview=true", input);
  assert.equal(preview.status, 200);
  const responses = await Promise.all([
    api("apps", input),
    api("apps", { ...input, redirectUris: [preset.callbacks[1]] }),
  ]);
  const [created, conflict] = responses.sort((a, b) => a.status - b.status);
  assert.equal(created.status, 201);
  assert.equal(conflict.status, 409);
  const { clientId, operationId } = await created.json();
  const remote = "apps/" + clientId;
  const current = await (await api(remote)).json();
  assert.equal(current.purpose, "admin");
  assert.equal(current.environment, "production");
  assert.equal(current.group, preset.group);
  assert.equal(current.private, true);
  assert.equal("entryPath" in current, false);
  assert.equal("registrationLimits" in current, false);
  delete process.env.SEER_ALLOWED_CALLBACKS;
  try {
    await assert.rejects(deliver(operationId), /Missing registration manifest/);
    process.env.SEER_ALLOWED_CALLBACKS = JSON.stringify({ studio: { ...preset, private: false } });
    await assert.rejects(deliver(operationId), /Approval invalidated/);
  } finally {
    process.env.SEER_ALLOWED_CALLBACKS = manifest;
  }
  await deliver(operationId);
  for (const change of [
    { private: false },
    { group: "authors" },
    { mfa: false },
    { policy: ordinary },
    { policy: { ...ordinary, purpose: "admin", group: "authors", private: true } },
    { scopes: ["openid"] },
    { redirectUris: custom.redirectUris },
  ])
    assert.equal((await api(remote, change, 2)).status, 400);
  const rotation = await api(remote + "/rotate-secret", undefined, 2);
  assert.equal(rotation.status, 202);
  const pending = await rotation.json();
  assert.equal(pending.state, "pending");
  assert.equal((await (await api(remote)).json()).delivery, "ready");
  const { approvals } = await (await call("tokens/" + tokenId)).json();
  assert.equal(approvals[0].id, pending.operationId);
  const outcome = await verify("tokens/approvals/" + pending.operationId + "/approve", {
    inputHash: approvals[0].inputHash,
  });
  assert.equal(outcome.result.delivery, "pending");
  assert.equal("clientSecret" in outcome.result, false);
  const credentials = await deliver(pending.operationId);
  assert.equal((await api(remote, { enabled: true }, 4)).status, 200);

  const { book, version, testVersion } = await (await call("policies")).json();
  const binding = book.apps[0];
  assert.equal(binding.mfa, true);
  assert.equal(binding.privateNetwork, true);
  assert.equal(binding.fallback, false);
  for (const change of [{ mfa: false }, { privateNetwork: false }, { fallback: true }]) {
    const draft = { ...book, apps: [{ ...binding, ...change }] };
    assert.equal((await call("policies", { book: draft, testVersion }, version)).status, 400);
  }
  binding.registeredGroup = true;
  await verify("policies", { book, testVersion }, version);
  const inNetwork = (request: Request) => {
    request.headers.set("x-seer-private-ingress", ingress);
    return app.handle(request);
  };
  const rp = await relyingParty(
    origin + "/api/auth",
    {
      id: clientId,
      name: preset.name,
      secret: credentials.clientSecret,
      service: credentials.serviceToken,
      callback: current.redirectUris[0],
      origin: site,
      purpose: preset.purpose,
      group: preset.group,
      scope: preset.scopes.join(" "),
    },
    inProcess(inNetwork),
  );
  const { url, checks } = await rp.begin();
  assert.equal((await app.handle(new Request(url))).status, 400);
  const member = await registerUser(app, "editor", { totp: true, group: preset.group });
  await app.setMembership(member.id, "authors", true);
  const browser = agent(origin, inNetwork);
  const challenge = await browser.submit(await browser.visit(url), {
    action: "login",
    email: member.email,
    password: member.password,
  });
  const consent = await browser.submit(challenge, {
    action: "totp",
    code: member.totp?.generate(),
  });
  assert.equal(consent.pathname, "/consent");
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const { profile } = await rp.redeem(callback, checks);
  assert.deepEqual(profile.groups, [preset.group]);

  const shortcuts = async (id: string, network: boolean) => {
    const headers = await privateHeaders(app.auth, id);
    const request = new Request(origin + "/api/v1/me/apps", { headers });
    const response = await (network ? inNetwork(request) : app.handle(request));
    assert.equal(response.status, 200);
    return (await response.json()).items;
  };
  const [blocked] = await shortcuts(member.id, false);
  assert.equal(blocked.entry, null);
  assert.equal(blocked.proofRequired, true);
  assert.equal(JSON.stringify(blocked).includes(site), false);
  const [shown] = await shortcuts(member.id, true);
  assert.equal(shown.entry, site + preset.entryPath);
  assert.ok(shown.lastUsedAt);
  await app.withdraw(member.id, clientId);
  assert.equal((await shortcuts(member.id, true))[0].lastUsedAt, shown.lastUsedAt);
  const guest = await registerUser(app, "guest", { group: preset.group });
  assert.deepEqual(await shortcuts(guest.id, true), []);
  await app.setMembership(member.id, preset.group, false);
  assert.deepEqual(await shortcuts(member.id, true), []);
  await db.pool.query("UPDATE service_binding SET disabled=true WHERE client_id=$1", [clientId]);
  assert.equal((await inNetwork(new Request((await rp.begin()).url))).status, 400);
  assert.equal((await (await call("clients/" + clientId)).json()).canEnable, false);
});
