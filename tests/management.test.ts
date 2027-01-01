import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { Ajv2020 } from "ajv/dist/2020";
import addFormats from "ajv-formats";
import { allScopes, type TokenConfig, tokenPattern } from "@/lib/management";
import { deliverCredentials } from "@/server/admin/delivery";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { admission, authorityAdmin, pending } from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { matchesNetwork } from "@/server/management/credentials";
import { openApi } from "@/server/management/openapi";
import { mergeBook } from "@/server/management/policies";
import { endpoint, routes } from "@/server/management/routes";
import { registerClient, registerUser, sessionCookie } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

const origin = "https://issuer.test";
const ingress = randomBytes(32).toString("hex");
const nonce = () => randomUUID();
let db: Awaited<ReturnType<typeof testDatabase>>;
let server: ReturnType<typeof createAuthority>;
const testSettings = {
  origin,
  secret: randomBytes(32).toString("hex"),
  privateIngressKey: ingress,
  trustClientIp: true,
};
before(async () => {
  db = await testDatabase();
  await migrateDatabase(db.pool);
  server = createAuthority(db.pool, testSettings);
});
after(async () => db?.close());
async function owner(name: string) {
  const person = await registerUser(server, name, { totp: true });
  await server.db.insert(authorityAdmin).values({ userId: person.id });
  let cookie = (await privateHeaders(server.auth, person.id)).get("cookie") ?? "";
  function consoleCall(
    path: string,
    method = "GET",
    data?: object,
    headers: Record<string, string> = {},
  ) {
    return server.handle(
      new Request(origin + "/api/v1/" + (path === "step-up/verify" ? path : "admin/" + path), {
        method,
        headers: {
          cookie,
          origin,
          "x-seer-private-ingress": ingress,
          "content-type": "application/json",
          ...headers,
        },
        body: data ? JSON.stringify(data) : undefined,
      }),
    );
  }
  const opened = await consoleCall("session", "POST", { code: person.totp?.generate() });
  assert.equal(opened.status, 200);
  cookie += "; " + sessionCookie(opened.headers);
  async function confirm(path: string, body?: object, version?: number, method = "POST") {
    const headers = {
      "idempotency-key": nonce(),
      ...(version ? { "if-match": '"' + version + '"' } : {}),
    };
    const submit = () => consoleCall(path, method, body, headers);
    const challenge = await submit();
    const data = await challenge.json();
    assert.equal(data.code, "step_up_required", path + " " + data.code);
    // Isolated Postgres fixture only. Simulate a new authenticator time step for each independent action.
    await db.pool.query(
      "DELETE FROM factor_counter WHERE factor_id IN (SELECT id FROM two_factor WHERE user_id=$1)",
      [person.id],
    );
    const proof = await consoleCall("step-up/verify", "POST", {
      code: person.totp?.generate(),
      challenge: data.challenge,
    });
    assert.equal(proof.status, 204);
    const response = await submit();
    const value = await response.json();
    assert.equal(response.ok, true, path + " " + value.code);
    return { value, submit, key: headers["idempotency-key"] };
  }
  async function create(overrides: Partial<TokenConfig> = {}) {
    const config: TokenConfig = {
      name: "Desktop",
      apps: null,
      networks: [],
      scopes: allScopes,
      mode: "confirm",
      ...overrides,
    };
    return confirm("tokens", { config, expiresAt: new Date(Date.now() + 86400000).toISOString() });
  }
  return { person, consoleCall, confirm, create };
}
const av = new Ajv2020({ strict: false });
addFormats(av);
const doc = openApi();
const responseChecks = new Map<string, ReturnType<typeof av.compile>>();
async function checkAPIResponse(response: Response, method: string, path: string) {
  const route = endpoint(method, path.split("?")[0] ?? "");
  if (!route) return;
  const key = route.id + "." + response.status;
  let check = responseChecks.get(key);
  if (!check) {
    type Operation = {
      responses: Record<string, { content: { "application/json": { schema: object } } }>;
    };
    const op = doc.paths["/" + route.path]?.[method.toLowerCase()] as Operation;
    const schema = op.responses[String(response.status)]?.content["application/json"].schema;
    assert.ok(schema, "Missing response type " + key);
    check = av.compile(schema);
    responseChecks.set(key, check);
  }
  const data = await response.clone().json();
  assert.ok(check(data), key + " " + av.errorsText(check.errors));
}

async function api(
  secret: string,
  path: string,
  method = "GET",
  body?: object,
  headers: Record<string, string> = {},
) {
  const response = await server.handle(
    new Request(origin + "/api/management/v1/" + path, {
      method,
      headers: {
        authorization: "Bearer " + secret,
        "x-seer-private-ingress": ingress,
        "content-type": "application/json",
        "x-seer-client-ip": "10.20.30.40",
        "idempotency-key": nonce(),
        ...headers,
      },
      body: body ? JSON.stringify(body) : undefined,
    }),
  );
  await checkAPIResponse(response, method, path);
  return response;
}
test("private origin, one-time display, role and security revisions, source allow list and restricted app visibility", async () => {
  const a = await owner("tokenowner");
  const registrar = await registerUser(server, "tokenapps");
  const one = await registerClient(server, registrar, "reader", "https://one.test");
  const two = await registerClient(server, registrar, "reader", "https://two.test");
  const {
    value: { secret, token },
    submit,
    key,
  } = await a.create({
    networks: ["10.20.30.0/24"],
    apps: [one.id],
    scopes: ["apps:read", "policies:read"],
  });
  assert.ok(tokenPattern.test(secret));
  assert.equal(token.suffix, secret.slice(-4));
  const headers = { "idempotency-key": key };
  const seen = await (await a.consoleCall("tokens/receipt", "GET", undefined, headers)).json();
  assert.deepEqual(Object.keys(seen).sort(), ["action", "confirmed", "operationId", "tokenId"]);
  assert.equal(seen.tokenId, token.id);
  assert.equal(seen.action, "token.create");
  assert.equal(seen.confirmed, true);
  const other = await owner("receiptother");
  const foreign = await other.consoleCall("tokens/receipt", "GET", undefined, headers);
  assert.deepEqual(await foreign.json(), { confirmed: false });
  const unknown = await a.consoleCall("tokens/receipt", "GET", undefined, {
    "idempotency-key": nonce(),
  });
  assert.deepEqual(await unknown.json(), { confirmed: false });
  assert.equal((await a.consoleCall("tokens/receipt")).status, 400);
  assert.ok(!JSON.stringify(await (await submit()).json()).includes(secret));
  assert.ok(!(await (await a.consoleCall("tokens")).text()).includes(secret));
  for (const table of ["personal_token", "admin_operation", "audit_event", "management_request"]) {
    const row = await db.pool.query(
      "SELECT count(*)::int AS n FROM " + table + " AS t WHERE row_to_json(t)::text LIKE $1",
      ["%" + secret + "%"],
    );
    assert.equal(row.rows[0].n, 0);
  }
  assert.equal(
    (await api(secret, "me", "GET", undefined, { "x-seer-private-ingress": "" })).status,
    404,
  );
  assert.equal(
    (
      await api(secret, "me", "GET", undefined, {
        "x-seer-client-ip": "192.0.2.1",
        "x-forwarded-for": "10.20.30.40",
      })
    ).status,
    403,
  );
  assert.equal((await api(secret, "me", "GET", undefined, { origin })).status, 403);
  assert.equal((await api(secret, "apps?limit=101")).status, 400);
  const grants = await (await api(secret, "me/permissions")).json();
  assert.equal(grants.restrictions.privateNetwork, true);
  assert.deepEqual(grants.restrictions.alwaysConfirm, [
    "apps:rotate",
    "users:roles",
    "settings:write",
  ]);
  const list = await (await api(secret, "apps?limit=1")).json();
  assert.deepEqual(
    list.items.map((x: { id: string }) => x.id),
    [one.id],
  );
  assert.equal(list.nextCursor, null);
  assert.equal((await api(secret, "apps/" + two.id)).status, 403);
  assert.equal((await api(secret, "apps/" + one.id)).status, 200);
  assert.equal((await api(secret, "users")).status, 403);
  assert.equal((await api(secret, "groups", "POST", { name: "New", key: "grp" })).status, 403);
  assert.equal((await api(secret, "tokens", "POST", {})).status, 404);
  assert.equal((await api(secret, "me")).status, 200);
  await db.pool.query("DELETE FROM authority_admin WHERE user_id=$1", [a.person.id]);
  assert.equal((await api(secret, "me")).status, 401);
  await server.db.insert(authorityAdmin).values({ userId: a.person.id });
  assert.equal((await api(secret, "me")).status, 401);
});
test("rotation keeps a bounded overlap, pause and revoke cover both generations", async () => {
  const a = await owner("rotator");
  const {
    value: { secret, token },
  } = await a.create();
  const path = "tokens/" + token.id;
  const { value: rotated, submit } = await a.confirm(path + "/rotate", { overlapHours: 24 }, 1);
  assert.notEqual(rotated.secret, secret);
  assert.equal((await (await submit()).json()).secret, undefined);
  for (const k of [secret, rotated.secret]) assert.equal((await api(k, "me")).status, 200);
  await a.confirm(path + "/pause", undefined, 2);
  for (const k of [secret, rotated.secret]) assert.equal((await api(k, "me")).status, 401);
  await a.confirm(path + "/resume", undefined, 3);
  assert.equal((await api(rotated.secret, "me")).status, 200);
  await db.pool.query(
    "UPDATE personal_token SET previous_until=now()-interval '1 minute' WHERE id=$1",
    [token.id],
  );
  assert.equal((await api(secret, "me")).status, 401);
  await a.confirm(path + "/revoke", undefined, 4);
  assert.equal((await api(rotated.secret, "me")).status, 401);
  assert.equal(
    (
      await db.pool.query(
        "SELECT digest IS NULL AND previous_digest IS NULL AS gone FROM personal_token WHERE id=$1",
        [token.id],
      )
    ).rows[0].gone,
    true,
  );
});
test("review rechecks identity, exact content, scope, target and version, then executes once", async () => {
  const a = await owner("reviewer");
  const b = await owner("otherowner");
  const {
    value: { secret, token },
  } = await a.create();
  const path = "tokens/" + token.id;
  const headers = { "idempotency-key": nonce(), "x-seer-client": "mcp" };
  const request = { key: "editors", name: "Blog editors" };
  const preview = await (await api(secret, "groups?preview=true", "POST", request, headers)).json();
  assert.equal(preview.requiresConfirmation, true);
  assert.equal((await api(secret, "groups/editors")).status, 404);
  const accepted = await api(secret, "groups", "POST", request, headers);
  assert.equal(accepted.status, 202);
  const { operationId } = await accepted.json();
  assert.equal((await api(secret, "groups/editors")).status, 404);
  assert.equal(
    (await api(secret, "groups", "POST", { ...request, name: "different" }, headers)).status,
    409,
  );
  assert.equal((await b.consoleCall(path)).status, 404);
  const review = "tokens/approvals/" + operationId + "/approve";
  const detail = await (await a.consoleCall(path)).json();
  assert.equal(detail.approvals.length, 1);
  const { inputHash } = detail.approvals[0];
  assert.equal(
    (await b.consoleCall(review, "POST", { inputHash }, { "idempotency-key": nonce() })).status,
    404,
  );
  assert.equal(
    (
      await a.consoleCall(
        review,
        "POST",
        { inputHash: "a".repeat(43) },
        { "idempotency-key": nonce() },
      )
    ).status,
    409,
  );
  await a.confirm(review, { inputHash });
  assert.equal((await (await api(secret, "operations/" + operationId)).json()).state, "done");
  assert.equal((await (await api(secret, "groups/editors")).json()).name, request.name);
  assert.equal(
    (await (await api(secret, "groups", "POST", request, headers)).json()).operationId,
    operationId,
  );
  assert.equal(
    (await api(secret, "groups/editors", "PATCH", { name: "next" }, { "if-match": '"2"' })).status,
    412,
  );
  const events = await db.pool.query(
    "SELECT source,action FROM audit_event WHERE token_id=$1 AND decision='allowed' AND operation_id=$2",
    [token.id, operationId],
  );
  assert.deepEqual(events.rows, [{ source: "MCP", action: "group.create" }]);
});
test("explicit automatic writes are idempotent and cannot silently change platform verification", async () => {
  const a = await owner("automation");
  const {
    value: { secret, token },
  } = await a.create({ mode: "automatic" });
  const headers = { "idempotency-key": nonce() };
  const apply = () => api(secret, "groups", "POST", { name: "Writers", key: "writers" }, headers);
  const pair = await Promise.all([apply(), apply()]);
  assert.equal(pair[0].status, 201);
  assert.deepEqual(await pair[0].json(), await pair[1].json());
  const patch = await api(
    secret,
    "settings",
    "PATCH",
    { defaultMethod: "securityKey" },
    { "if-match": '"1"' },
  );
  assert.equal(patch.status, 202);
  assert.equal((await (await api(secret, "settings")).json()).defaultMethod, "otp");
  const current = await (await a.consoleCall("tokens/" + token.id)).json();
  const { inputHash, id } = current.approvals[0];
  await a.confirm("tokens/approvals/" + id + "/approve", { inputHash });
  assert.equal((await (await api(secret, "settings")).json()).defaultMethod, "securityKey");
  await db.pool.query(
    "UPDATE personal_token SET expires_at=now()-interval '1 minute' WHERE id=$1",
    [token.id],
  );
  assert.equal((await api(secret, "me")).status, 401);
});
test("CIDR limits reject a missing source, scoped policies cannot mutate shared rules", () => {
  assert.ok(matchesNetwork(["2001:db8::/32"], "2001:db8::1"));
  assert.equal(matchesNetwork(["192.0.2.0/24"], null), false);
  assert.equal(matchesNetwork(["10.0.0.1/33"], "10.0.0.1"), false);
  const binding = {
    order: ["shared"],
    minutes: 30,
    mfa: true,
    privateNetwork: false,
    fallback: false,
    origins: [],
  };
  const rule = {
    id: "shared",
    effect: "allow" as const,
    include: ["everyone"],
    require: [],
    exclude: [],
    name: "Members",
  };
  const book = {
    apps: [
      { ...binding, clientId: "a" },
      { ...binding, clientId: "b" },
    ],
    rules: [rule],
    sets: [],
  };
  assert.equal(
    mergeBook(
      book,
      { ...book, apps: book.apps.slice(0, 1), rules: [{ ...rule, name: "changed" }] },
      ["a"],
    ),
    undefined,
  );
  assert.ok(mergeBook(book, { ...book, apps: book.apps.slice(0, 1) }, ["a"]));
  const staff = { id: "staff", name: "Editors", members: ["group:editors"] };
  const selected = {
    apps: book.apps.slice(0, 1),
    rules: [{ ...rule, include: ["set:staff"] }],
    sets: [staff],
  };
  // A saved rule can refer to a set before it is assigned to any application.
  const saved = { ...rule, id: "draft", exclude: ["set:staff"] };
  const library = { ...selected, rules: [...selected.rules, saved] };
  assert.equal(
    mergeBook(library, { ...selected, sets: [{ ...staff, members: ["everyone"] }] }, ["a"]),
    undefined,
  );
  assert.deepEqual(
    mergeBook(library, { ...selected, rules: [rule], sets: [] }, ["a"])?.sets,
    selected.sets,
  );
  assert.ok(
    mergeBook(selected, { ...selected, sets: [{ ...staff, members: ["everyone"] }] }, ["a"]),
  );
});

function managed(secret: string, source: string) {
  return async (path: string, method = "GET", body?: object, version?: number, status = 200) => {
    const response = await api(secret, path, method, body, {
      "x-seer-client-ip": source,
      ...(version ? { "if-match": JSON.stringify(String(version)) } : {}),
    });
    const result = await response.json();
    assert.equal(
      response.status,
      status,
      method + " " + path + " " + response.status + " " + (result.code ?? ""),
    );
    return result;
  };
}
test("application lifecycle: independent delivery, precise origins, versioning, rotation and retirement", async (t) => {
  const a = await owner("appoperator");
  const {
    value: { secret, token },
  } = await a.create({ mode: "automatic" });
  const request = managed(secret, "10.20.30.41");
  const application = "blog-reader";
  const site = "https://articles.test";
  const body = {
    application,
    name: "Reader",
    redirectUris: [site + "/auth/callback"],
    scopes: ["openid", "profile", "email"],
  };
  const iconPixels = Buffer.alloc(4096).toString("base64");
  assert.ok(!JSON.stringify(doc.paths["/apps"]).includes("iconPixels"));
  await request("apps", "POST", { ...body, iconPixels }, undefined, 400);
  const plan = await request("apps?preview=true", "POST", body);
  assert.equal(plan.requiresConfirmation, false);
  const created = await request("apps", "POST", body, undefined, 201);
  const clientId = created.clientId;
  assert.ok(clientId);
  const path = "apps/" + clientId;
  assert.equal(created.delivery, "pending");
  assert.ok(!("clientSecret" in created));
  await request(path, "PATCH", { iconPixels }, 1, 404);
  await request(path, "DELETE", undefined, 1, 409);
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-pat-delivery-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const deliver = async (id: string) => {
    assert.equal(
      await deliverCredentials(server.db, id, join(dir, id + ".json"), "issue"),
      "delivered",
    );
    const current = await request(path);
    assert.equal(current.delivery, "ready");
    assert.ok(!("clientSecret" in current));
    assert.equal(current.enabled, false);
    return current;
  };
  const registered = await deliver(created.operationId);
  const { version, testVersion } = await request("policies");
  const configure = (origins: string[], vp = version, vt = testVersion, status = 200) =>
    request(path + "/origins", "PUT", { origins, testVersion: vt }, vp, status);
  await configure(["https://other.test"], version, testVersion, 400);
  await configure([site], version, testVersion + 1, 412);
  await configure([site]);
  await configure([], version, testVersion, 412);
  const published = await request("policies");
  assert.deepEqual(
    published.book.apps.find((b: { clientId: string }) => b.clientId === clientId)?.origins,
    [site],
  );
  await request(path, "DELETE", undefined, registered.version, 409);
  await configure([], published.version);
  const ready = await request(path);
  const enabled = await request(path, "PATCH", { enabled: true }, ready.version);
  await request(path, "DELETE", undefined, enabled.version, 409);
  const stopped = await request(path, "PATCH", { enabled: false }, enabled.version);
  const rotate = await request(path + "/rotate-secret", "POST", undefined, stopped.version, 202);
  assert.equal(rotate.state, "pending");
  assert.equal((await request(path)).delivery, "ready");
  const { approvals } = await (await a.consoleCall("tokens/" + token.id)).json();
  assert.equal(approvals[0].id, rotate.operationId);
  await a.confirm("tokens/approvals/" + rotate.operationId + "/approve", {
    inputHash: approvals[0].inputHash,
  });
  const outcome = await request("operations/" + rotate.operationId);
  assert.equal(outcome.state, "done");
  assert.equal(outcome.result.delivery, "pending");
  assert.ok(!("clientSecret" in outcome.result));
  const after = await deliver(rotate.operationId);
  const restricted = await a.create({ apps: [clientId], scopes: ["apps:read"] });
  const restrictedPath = "tokens/" + restricted.value.token.id;
  const blocked = async () => {
    const result = await request(path, "DELETE", undefined, after.version, 409);
    assert.equal(result.code, "app_in_use");
  };
  await blocked();
  await a.confirm(restrictedPath + "/pause", undefined, 1);
  await blocked();
  await a.confirm(restrictedPath + "/revoke", undefined, 2);
  const deleted = await request(path, "DELETE", undefined, after.version);
  assert.equal(deleted.deleted, true);
  await request(path, "GET", undefined, undefined, 404);
  assert.equal(
    (await request("policies")).book.apps.some(
      (b: { clientId: string }) => b.clientId === clientId,
    ),
    false,
  );
});

test("application sessions use opaque handles and revoke only the selected admission", async () => {
  const a = await owner("sessionoperator");
  const person = await registerUser(server, "sessionreader");
  const app = await registerClient(server, person, "reader", "https://reader.test");
  const other = await registerClient(server, person, "reader", "https://other.test");
  const {
    value: { secret },
  } = await a.create({
    mode: "automatic",
    apps: [app.id],
    scopes: ["sessions:read", "sessions:revoke"],
  });
  const request = managed(secret, "10.20.30.42");
  const path = "apps/" + app.id + "/sessions";
  await request("apps/" + other.id + "/sessions", "GET", undefined, undefined, 403);
  await request("users/" + person.id + "/sessions", "GET", undefined, undefined, 403);
  await request("users/" + person.id + "/sessions", "DELETE", undefined, 1, 403);
  const internal = [nonce(), nonce()];
  for (const id of internal) {
    const expiresAt = new Date(Date.now() + 600_000);
    await server.db.insert(pending).values({
      id,
      clientId: app.id,
      userId: person.id,
      sessionId: id,
      securityVersion: 1,
      policyVersion: 1,
      grantVersion: 1,
      requestHash: id,
      nonceHash: id,
      state: "admitted",
      verifiedAt: new Date(),
      expiresAt,
    });
    await server.db
      .insert(admission)
      .values({ id, transactionId: id, startedAt: new Date(), expiresAt });
  }
  const page = await request(path + "?limit=1");
  assert.equal(page.items.length, 1);
  assert.ok(page.nextCursor);
  assert.ok(!internal.some((id) => JSON.stringify(page).includes(id)));
  const second = await request(path + "?cursor=" + page.nextCursor);
  assert.equal(second.items.length, 1);
  assert.equal(second.nextCursor, null);
  const { id, version } = page.items[0];
  await request("apps/" + other.id + "/sessions/" + id, "DELETE", undefined, version, 403);
  await request(path + "/" + id, "DELETE", undefined, version + 1, 412);
  await request(path + "/" + id, "DELETE", undefined, version);
  const remaining = await request(path);
  assert.deepEqual(
    remaining.items.map((r: { id: string }) => r.id),
    [second.items[0].id],
  );
  assert.equal(
    (
      await db.pool.query("select count(*) as n from revocation_outbox where client_id=$1", [
        app.id,
      ])
    ).rows[0].n,
    "1",
  );
});

test("directory, roles, membership changes, devices and audit rows use the current principal version", async () => {
  const a = await owner("directoryoperator");
  const person = await registerUser(server, "directorytester", { totp: true });
  const {
    value: { secret, token },
  } = await a.create({ mode: "automatic" });
  const request = managed(secret, "10.20.30.43");
  const path = "users/" + person.id;
  const byName = await request("users?q=directorytester");
  assert.equal(byName.items[0].id, person.id);
  const group = await request(
    "groups",
    "POST",
    { key: "testers", name: "Test team" },
    undefined,
    201,
  );
  await request("groups/testers", "PATCH", { name: "QA" }, group.version);
  const teams = await request("groups?q=QA");
  assert.equal(teams.items[0].key, "testers");
  const member = "groups/testers/members/" + person.id;
  const current = async () => (await request(path)).version;
  const v = await current();
  await request(member, "PUT", undefined, v);
  assert.equal((await request("groups/testers/members")).items[0].id, person.id);
  await request(member, "DELETE", undefined, v, 412);
  await request(member, "DELETE", undefined, await current());
  const change = await request(path + "/groups", "PUT", { groups: ["testers"] }, await current());
  const details = await request(path);
  assert.deepEqual(details.groups, ["testers"]);
  for (const k of ["hasPassword", "github", "passkeys"]) assert.equal(k in details, false);
  const events = await request("audit-events?operationId=" + change.operationId);
  assert.ok(events.items.length >= 2);
  assert.ok(
    events.items.every(
      (row: { source: string; tokenId: string }) =>
        row.source === "API" && row.tokenId === token.id,
    ),
  );
  const role = await request(
    path + "/role",
    "PATCH",
    { role: "authority_admin", granted: true },
    await current(),
    202,
  );
  assert.equal((await request(path)).admin, false);
  const { approvals } = await (await a.consoleCall("tokens/" + token.id)).json();
  await a.confirm("tokens/approvals/" + role.operationId + "/approve", {
    inputHash: approvals[0].inputHash,
  });
  assert.equal((await request(path)).admin, true);
  const sessions = await request(path + "/sessions");
  assert.ok(sessions.items[0].id.startsWith("dev_"));
  await request(
    path + "/sessions/" + sessions.items[0].id,
    "DELETE",
    undefined,
    sessions.version,
    202,
  );
  assert.ok(
    !(await request(path + "/sessions")).items.some(
      (r: { id: string }) => r.id === sessions.items[0].id,
    ),
  );
  await privateHeaders(server.auth, person.id);
  await request(path + "/sessions", "DELETE", undefined, await current(), 202);
  assert.equal((await request(path + "/sessions")).items.length, 0);
  await request(
    path,
    "PATCH",
    { status: "disabled", reasonCode: "access_removed" },
    await current(),
  );
  assert.equal((await request(path)).status, "disabled");
  await request(path, "PATCH", { status: "active", reasonCode: "restored" }, await current());
  assert.equal((await request(path)).status, "active");
});

test("simulations are read-only and publication is bound to both test and policy versions", async () => {
  const a = await owner("policyoperator");
  const person = await registerUser(server, "policyreader");
  const app = await registerClient(server, person, "reader", "https://publish.test");
  const other = await registerClient(server, person, "reader", "https://private.test");
  const {
    value: { secret },
  } = await a.create({ mode: "automatic" });
  const request = managed(secret, "10.20.30.44");
  const input = { clientId: app.id, userId: person.id, proof: "verified", network: "public" };
  const before = await request("policies");
  const decision = await request("policies/simulate", "POST", input);
  assert.equal(decision.version, before.version);
  assert.ok(["allow", "deny", "verify"].includes(decision.verdict));
  assert.deepEqual((await request("policies/explain", "POST", input)).trace, decision.trace);
  const tests = [{ id: "reader-rule", name: "Blog reader", ...input, expected: decision.verdict }];
  const { version: testVersion } = await request(
    "policies/tests",
    "PUT",
    { tests },
    before.testVersion,
  );
  assert.equal(testVersion, before.testVersion + 1);
  const { book, version } = before;
  await request("policies", "PUT", { book, testVersion: before.testVersion }, version, 412);
  await request("policies", "PUT", { book, testVersion }, version);
  assert.equal((await request("policies")).version, version + 1);
  const scoped = await a.create({
    mode: "automatic",
    apps: [app.id],
    scopes: ["apps:read", "apps:write", "policies:read", "policies:publish"],
  });
  const restricted = managed(scoped.value.secret, "10.20.30.45");
  const visible = await restricted("policies");
  assert.deepEqual(
    visible.book.apps.map((x: { clientId: string }) => x.clientId),
    [app.id],
  );
  await restricted(
    "apps/" + other.id + "/origins",
    "PUT",
    { origins: [], testVersion },
    visible.version,
    403,
  );
  await restricted("policies", "PUT", { book, testVersion }, visible.version, 403);
  await restricted("policies", "PUT", { book: visible.book, testVersion }, visible.version);
  const unchanged = (await request("policies")).book.apps.find(
    (x: { clientId: string }) => x.clientId === other.id,
  );
  assert.deepEqual(
    unchanged,
    book.apps.find((x: { clientId: string }) => x.clientId === other.id),
  );
});

test("renaming preserves approvals and request retries, unchanged settings have no side effects", async () => {
  const a = await owner("labels");
  const config: TokenConfig = {
    name: "Desktop",
    apps: null,
    scopes: ["groups:read", "groups:write"],
    networks: [],
    mode: "confirm",
  };
  const {
    value: { secret, token },
  } = await a.create(config);
  const path = "tokens/" + token.id;
  const detail = async () => (await a.consoleCall(path)).json();
  const headers = { "idempotency-key": nonce(), "x-seer-client": "mcp" };
  const add = () =>
    api(secret, "groups", "POST", { key: "review-rename", name: "Rename" }, headers);
  const { operationId } = await (await add()).json();
  const [draft] = (await detail()).approvals;
  const editHeaders = () => ({ "idempotency-key": nonce(), "if-match": '"1"' });
  const unchanged = await a.consoleCall(
    path,
    "PATCH",
    { ...config, scopes: [...config.scopes].reverse() },
    editHeaders(),
  );
  assert.equal(unchanged.status, 200);
  assert.equal((await unchanged.json()).token.version, 1);
  assert.equal((await detail()).approvals[0].id, operationId);
  const renamed = await a.confirm(path, { ...config, name: "Laptop" }, token.version, "PATCH");
  assert.equal(renamed.value.token.version, 2);
  assert.equal(renamed.value.token.name, "Laptop");
  assert.equal((await (await add()).json()).operationId, operationId);
  assert.equal((await (await api(secret, "operations/" + operationId)).json()).state, "pending");
  assert.equal((await detail()).approvals[0].inputHash, draft.inputHash);
  assert.equal((await a.consoleCall(path, "PATCH", config, editHeaders())).status, 412);
  await a.confirm("tokens/approvals/" + draft.id + "/approve", { inputHash: draft.inputHash });
  assert.equal((await api(secret, "groups/review-rename")).status, 200);
});
test("permission edits discard outstanding approvals and recheck scopes on the same token", async () => {
  const admin = await owner("editorperson");
  const {
    value: { token, secret },
  } = await admin.create();
  const original = { key: "editors-unconfirmed", name: "Waiting" };
  const headers = { "idempotency-key": nonce() };
  const pending = await (await api(secret, "groups", "POST", original, headers)).json();
  const detail = "tokens/" + token.id;
  const approvals = async () => (await (await admin.consoleCall(detail)).json()).approvals;
  const [draft] = await approvals();
  assert.equal(draft.id, pending.operationId);
  const config: TokenConfig = {
    name: "Read only",
    networks: ["10.20.30.0/24"],
    scopes: ["groups:read"],
    apps: null,
    mode: "confirm",
  };
  const saved = await admin.confirm(detail, config, token.version, "PATCH");
  assert.equal(saved.value.token.version, token.version + 1);
  assert.ok(!("secret" in saved.value));
  assert.deepEqual(await approvals(), []);
  assert.equal((await api(secret, "operations/" + pending.operationId)).status, 404);
  assert.equal((await api(secret, "groups", "POST", original, headers)).status, 403);
  const old = await admin.consoleCall(
    "tokens/approvals/" + draft.id + "/approve",
    "POST",
    { inputHash: draft.inputHash },
    { "idempotency-key": nonce() },
  );
  assert.equal(old.status, 409);
  assert.equal((await api(secret, "groups/" + original.key)).status, 404);
  assert.equal((await api(secret, "groups")).status, 200);
  assert.equal(
    (await api(secret, "me", "GET", undefined, { "x-seer-client-ip": "10.0.0.5" })).status,
    403,
  );
  assert.equal(
    (
      await admin.consoleCall(detail, "PATCH", config, {
        "idempotency-key": nonce(),
        "if-match": '"1"',
      })
    ).status,
    412,
  );
});

test("denied or timed out MCP changes are never applied on retry", async () => {
  const a = await owner("declinereviewer");
  const {
    value: { secret, token },
  } = await a.create({ scopes: ["groups:read", "groups:write"] });
  for (const expired of [false, true]) {
    const headers = { "idempotency-key": nonce(), "x-seer-client": "mcp" };
    const body = { key: expired ? "team-expired" : "team-denied", name: "Meeting" };
    const submit = () => api(secret, "groups", "POST", body, headers);
    const { operationId } = await (await submit()).json();
    const { approvals } = await (await a.consoleCall("tokens/" + token.id)).json();
    const review = "tokens/approvals/" + operationId;
    const data = {
      inputHash: approvals.find((row: { id: string }) => row.id === operationId).inputHash,
    };
    if (expired)
      await db.pool.query(
        "UPDATE management_request SET expires_at=now()-interval '1 second' WHERE id=$1",
        [operationId],
      );
    else await a.confirm(review + "/deny", data);
    assert.equal(
      (await (await api(secret, "operations/" + operationId)).json()).state,
      expired ? "expired" : "denied",
    );
    assert.equal((await submit()).status, expired ? 409 : 403);
    assert.equal(
      (await a.consoleCall(review + "/approve", "POST", data, { "idempotency-key": nonce() }))
        .status,
      409,
    );
    assert.equal((await api(secret, "groups/" + body.key)).status, 404);
  }
});

test("permanent access is opt-in, checked again on use and revocable when disabled", async (t) => {
  const a = await owner("operatorpermanent");
  const config: TokenConfig = {
    name: "CI",
    scopes: ["apps:read"],
    apps: null,
    mode: "confirm",
    networks: [],
  };
  const body = { config, expiresAt: null };
  assert.equal(
    (await a.consoleCall("tokens", "POST", body, { "idempotency-key": nonce() })).status,
    400,
  );
  const current = server;
  t.after(() => {
    server = current;
  });
  server = createAuthority(db.pool, { ...testSettings, allowPermanentTokens: true });
  const {
    value: { token, secret },
  } = await a.confirm("tokens", body);
  assert.equal(token.expiresAt, null);
  assert.equal((await api(secret, "me")).status, 200);
  server = current;
  assert.equal((await api(secret, "me")).status, 401);
  const detail = "tokens/" + token.id;
  assert.equal((await (await a.consoleCall(detail)).json()).token.status, "invalid");
  await a.confirm(detail + "/revoke", undefined, token.version);
  server = createAuthority(db.pool, { ...testSettings, allowPermanentTokens: true });
  assert.equal((await api(secret, "me")).status, 401);
});
test("the generated contract describes a real successful response from every operation", async () => {
  const user = await owner("schemaowner");
  const token = await user.create({ scopes: ["groups:read"] });
  const request = managed(token.value.secret, "10.20.30.48");
  await request("me");
  await request("groups");
  const keys = [...responseChecks.keys()].filter((k) => k.split(".")[1]?.startsWith("2"));
  assert.deepEqual(
    routes.filter((r) => !keys.some((k) => k.startsWith(r.id + "."))).map((r) => r.id),
    [],
  );
});
