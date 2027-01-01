import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { mkdtemp, readFile, realpath, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, beforeEach, test } from "node:test";
import { groupsOf, published } from "@/server/access/rules";
import { record } from "@/server/admin/audit";
import { catalog } from "@/server/admin/catalog";
import { deliverCredentials } from "@/server/admin/delivery";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { attempts, authorityAdmin, directoryGroup, outbox } from "@/server/db/schema";
import { placeholderEmail } from "@/server/identity/address";
import { privateHeaders } from "@/server/identity/private-session";
import { testDatabase } from "./support/postgres";
import { agent, inProcess, relyingParty } from "./support/protocol";

const serviceOrigin = "https://review.test";
const origin = "https://issuer.test";
let database: Awaited<ReturnType<typeof testDatabase>>;

import { registerUser, sessionCookie } from "./support/fixtures";

const ingress = randomBytes(32).toString("hex");
const secret = randomBytes(32).toString("hex");
let server: ReturnType<typeof createAuthority>;
after(async () => database?.close());
before(async () => {
  database = await testDatabase();
  await migrateDatabase(database.pool);
  server = createAuthority(database.pool, {
    origin,
    secret,
    serviceOrigin,
    privateIngressKey: ingress,
    catalog: catalog(
      JSON.stringify({
        library: {
          name: "Library",
          purpose: "reader",
          private: false,
          group: null,
          listed: false,
          callbacks: ["https://reader.example.test/auth/callback"],
          scopes: ["openid", "profile", "email"],
        },
        reports: {
          name: "Reports",
          purpose: "admin",
          group: "report-managers",
          private: false,
          listed: true,
          callbacks: ["https://reports.example.test/oauth2/callback"],
          scopes: ["openid"],
        },
        board: {
          name: "Board",
          purpose: "admin",
          group: "board-owners",
          private: true,
          listed: true,
          callbacks: ["https://board.example.test/auth/callback"],
          scopes: ["openid", "profile", "email", "groups"],
        },
        editor: {
          name: "Editor",
          purpose: "admin",
          group: "editors",
          private: true,
          listed: false,
          callbacks: ["https://edit.example.test/auth/callback"],
          scopes: ["openid", "profile", "email"],
        },
      }),
    ),
  });
  await server.db.insert(directoryGroup).values([
    { key: "board-owners", name: "Board owners" },
    { key: "editors", name: "Editors" },
    { key: "report-managers", name: "Report managers" },
  ]);
});
// Requests without a gateway share one source limit. Keep retries within each case together.
beforeEach(async () => {
  await server.db.delete(attempts);
});

type Member = Awaited<ReturnType<typeof registerUser>>;
async function operator(name: string, admin = true) {
  const user = await registerUser(server, name, { totp: true });
  user.cookie = (await privateHeaders(server.auth, user.id)).get("cookie") ?? "";
  if (admin) await server.db.insert(authorityAdmin).values({ userId: user.id });
  return user;
}
function request(
  user: Member,
  path: string,
  method = "GET",
  data?: object,
  headers: Record<string, string> = {},
) {
  return server.handle(
    new Request(`${origin}/api/v1/${path.startsWith("/") ? path.slice(1) : `admin/${path}`}`, {
      method,
      headers: {
        cookie: user.cookie,
        origin,
        "x-seer-private-ingress": ingress,
        "content-type": "application/json",
        ...headers,
      },
      body: data ? JSON.stringify(data) : undefined,
    }),
  );
}
function code(user: Member, step = 0) {
  return user.totp?.generate({ timestamp: Date.now() + step * 30000 });
}
const formContexts = new WeakMap<Member, string>();
async function open(user: Member, step = 0) {
  const result = await request(user, "session", "POST", {
    code: code(user, step),
  });
  assert.equal(result.status, 200);
  const session = sessionCookie(result.headers);
  assert.ok(session.startsWith("__Host-seer.admin="));
  user.cookie += `; ${session}`;
  const { formContext } = await result.json();
  assert.match(formContext, /^[\w-]{43}$/);
  assert.ok(!user.cookie.includes(formContext));
  formContexts.set(user, formContext);
}
test("V10 · private ingress, center session, independent role, verified admin cookie and finite idle window", async () => {
  const regular = await operator("ordinary", false);
  await server.setMembership(regular.id, "board-owners", true);
  assert.equal(
    (
      await request(regular, "users", "GET", undefined, {
        "x-seer-private-ingress": "forged",
        "x-forwarded-for": "127.0.0.1",
      })
    ).status,
    404,
  );
  assert.equal((await request(regular, "session", "POST", { code: code(regular) })).status, 403);
  const admin = await operator("ops");
  assert.equal((await request(admin, "users")).status, 403);
  const prior = admin.cookie;
  await open(admin);
  const activity = async () =>
    (
      await database.pool.query("select last_active from admin_session where user_id=$1", [
        admin.id,
      ])
    ).rows[0].last_active.getTime();
  const seen = await activity();
  const found = await request(admin, "users/search", "POST", {
    q: regular.email,
  });
  assert.equal(found.status, 200);
  assert.equal((await found.json()).items[0].id, regular.id);
  assert.equal((await request(admin, "users/search", "POST", { limit: 101 })).status, 400);
  assert.equal(await activity(), seen);
  const page = await request(admin, "users?limit=1");
  assert.equal(page.status, 200);
  const result = await page.json();
  assert.equal(result.items.length, 1);
  assert.ok(result.nextCursor);
  assert.equal((await request(admin, "users?limit=101")).status, 400);
  assert.equal((await request(admin, "users", "GET", undefined, { cookie: prior })).status, 403);
  assert.equal(
    (
      await request(admin, "session", "DELETE", undefined, {
        origin: "https://bad.test",
      })
    ).status,
    403,
  );
  await database.pool.query(
    "UPDATE admin_session SET last_active = now() - interval '30 minutes' WHERE user_id = $1",
    [admin.id],
  );
  assert.equal((await request(admin, "users")).status, 403);
});
test("V13 · challenge binds body, version, key and authenticated device, then executes once", async () => {
  const admin = await operator("lead");
  const target = await registerUser(server, "readerop");
  await open(admin);
  const path = `users/${target.id}`;
  const headers = { "idempotency-key": randomUUID(), "if-match": '"1"' };
  const body = { status: "disabled", reasonCode: "access_removed" };
  const run = () => request(admin, path, "PATCH", body, headers);
  const start = await run();
  assert.equal(start.status, 403);
  const challenge = await start.json();
  assert.equal(challenge.code, "step_up_required");
  assert.equal(
    (await request(admin, path, "PATCH", { ...body, status: "active" }, headers)).status,
    409,
  );
  assert.equal(
    (
      await request(admin, "/step-up/verify", "POST", {
        challenge: challenge.challenge,
        code: code(admin, 1),
      })
    ).status,
    204,
  );
  const completed = await Promise.all([run(), run()]);
  assert.equal(completed[0].status, 200);
  assert.deepEqual(await completed[0].json(), await completed[1].json());
  const detail = await (await request(admin, path)).json();
  assert.equal(detail.status, "disabled");
  assert.equal(detail.version, 2);
  assert.equal(
    (
      await request(admin, path, "PATCH", body, {
        ...headers,
        "idempotency-key": randomUUID(),
      })
    ).status,
    412,
  );
  const log = await (await request(admin, `audit?target=${target.id}&decision=allowed`)).json();
  assert.equal(log.items.length, 1);
  assert.equal(log.items[0].reason, "access_removed");
  const receipt = await (await request(admin, `operations/${log.items[0].operationId}`)).json();
  assert.deepEqual(receipt.notifications, {
    total: 0,
    pending: 0,
    failed: 0,
    confirmed: 0,
  });
  assert.equal((await request(target, "/me/sessions")).status, 403);
});

async function authorize(
  user: Member,
  path: string,
  method: string,
  body?: object,
  version?: number,
) {
  const headers: Record<string, string> = { "idempotency-key": randomUUID() };
  if (version) headers["if-match"] = `"${version}"`;
  const apply = () => request(user, path, method, body, headers);
  const initial = await apply();
  const info = await initial.json();
  assert.equal(info.code, "step_up_required");
  const verify = await request(user, "/step-up/verify", "POST", {
    challenge: info.challenge,
    code: code(user, 1),
  });
  assert.equal(verify.status, 204);
  return apply;
}
test("V13 · audit failure rolls back both revoke and consumption, and a swapped device is invisible", async () => {
  const admin = await operator("auditor");
  await open(admin);
  const owner = await registerUser(server, "victim");
  const other = await registerUser(server, "unrelated");
  const devices = await (await request(admin, `users/${owner.id}/sessions`)).json();
  const device = devices.items[0].id;
  assert.equal(
    (
      await request(admin, `users/${other.id}/sessions/${device}`, "DELETE", undefined, {
        "idempotency-key": randomUUID(),
        "if-match": '"1"',
      })
    ).status,
    404,
  );
  const run = await authorize(
    admin,
    `users/${owner.id}/sessions/${device}`,
    "DELETE",
    undefined,
    1,
  );
  await database.pool.query(
    "ALTER TABLE audit_event ADD CONSTRAINT fail_audit CHECK (action <> 'session.revoke') NOT VALID",
  );
  try {
    assert.equal((await run()).status, 503);
    assert.ok(
      await server.auth.api.getSession({
        headers: new Headers({ cookie: owner.cookie }),
      }),
    );
  } finally {
    await database.pool.query("ALTER TABLE audit_event DROP CONSTRAINT fail_audit");
  }
  assert.equal((await run()).status, 202);
  assert.equal(
    await server.auth.api.getSession({
      headers: new Headers({ cookie: owner.cookie }),
    }),
    null,
  );
  assert.ok(
    await server.auth.api.getSession({
      headers: new Headers({ cookie: other.cookie }),
    }),
  );
  await assert.rejects(database.pool.query("delete from audit_event"));
});
test("V13/V22 · only an approved callback is registered, delivery read-back, real login then rotate exactly once", async (t) => {
  const admin = await operator("apps");
  const enableAdmin = await operator("enabler");
  const rotateAdmin = await operator("rotation");
  await Promise.all([admin, enableAdmin, rotateAdmin].map((member) => open(member)));
  const callback = "https://reader.example.test/auth/callback";
  const body = {
    application: "library",
    name: "Demo reader",
    redirectUris: [callback],
    scopes: ["openid", "profile", "email"],
  };
  const forged = await request(
    admin,
    "clients",
    "POST",
    { ...body, redirectUris: [`${callback}.extra`] },
    { "idempotency-key": randomUUID() },
  );
  assert.equal(forged.status, 400);
  // Neither a second application key nor a replacement policy may repurpose
  // a reserved management callback as a reader login.
  const restricted = {
    ...body,
    application: "editor",
    redirectUris: ["https://edit.example.test/auth/callback"],
  };
  for (const input of [
    { ...body, iconPixels: Buffer.alloc(4096).toString("base64") },
    { ...restricted, application: "another-app" },
    {
      ...restricted,
      policy: { purpose: "reader", private: false, group: null, listed: true },
    },
    {
      ...restricted,
      policy: {
        purpose: "admin",
        private: false,
        group: "editors",
        listed: false,
      },
    },
  ]) {
    assert.equal(
      (
        await request(admin, "clients", "POST", input, {
          "idempotency-key": randomUUID(),
        })
      ).status,
      400,
    );
  }
  for (const scopes of [["openid"], [...body.scopes, "groups"], ["openid", "profile", "profile"]]) {
    const rejected = await request(
      admin,
      "clients",
      "POST",
      { ...body, scopes },
      { "idempotency-key": randomUUID() },
    );
    assert.equal(rejected.status, 400);
  }
  const create = await authorize(admin, "clients", "POST", body);
  const created = await create();
  assert.equal(created.status, 201);
  const { clientId, operationId, enabled } = await created.json();
  assert.equal(enabled, false);
  const root = await mkdtemp(join(await realpath(tmpdir()), "seer-credentials-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const path = join(root, "first.json");
  const deliver = (op: string, path: string, mode: "issue" | "reconcile") =>
    deliverCredentials(server.db, op, path, mode);
  assert.equal(await deliver(operationId, path, "issue"), "delivered");
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const stored = JSON.parse(await readFile(path, "utf8"));
  assert.equal(stored.clientId, clientId);
  const client = {
    id: clientId,
    secret: stored.clientSecret,
    service: stored.serviceToken,
    callback,
    origin: new URL(callback).origin,
    scope: body.scopes.join(" "),
    name: body.name,
    purpose: "reader" as const,
    group: null,
  };
  const rp = await relyingParty(`${origin}/api/auth`, client, inProcess(server.handle));
  const begin = await rp.begin();
  assert.equal((await server.handle(new Request(begin.url))).status, 400);
  const endpoint = `clients/${clientId}`;
  const delivered = await (await request(admin, endpoint)).json();
  assert.equal(delivered.delivery, "ready");
  assert.equal(delivered.lastDeliveryAt, new Date(delivered.lastDeliveryAt).toISOString());
  assert.equal(delivered.lastRotationAt, null);
  assert.equal(delivered.listed, false);
  assert.equal(delivered.requiresMfa, false);
  assert.ok(!JSON.stringify(delivered).includes(stored.clientSecret));
  for (const forged of [
    { group: "board-owners" },
    { private: false },
    { listed: true },
    { requiresMfa: false },
  ]) {
    assert.equal(
      (await request(admin, endpoint, "PATCH", forged, confirmed(admin, 2))).status,
      400,
    );
  }
  const enable = await authorize(enableAdmin, endpoint, "PATCH", { enabled: true }, 2);
  assert.equal((await enable()).status, 200);
  const visitor = await registerUser(server, "catalogreader");
  const deniedBrowser = agent(origin, server.handle);
  const deniedStart = await rp.begin();
  const denied = await deniedBrowser.submit(await deniedBrowser.visit(deniedStart.url), {
    action: "login",
    email: visitor.email,
    password: visitor.password,
  });
  assert.equal(denied.searchParams.get("error"), "access_denied");
  const publisher = await operator("publisher");
  await open(publisher);
  const snapshot = await request(publisher, "policies");
  assert.equal(snapshot.status, 200);
  const { book, version, testVersion } = await snapshot.json();
  const row = book.apps.find((a: { clientId: string }) => a.clientId === clientId);
  assert.equal(row.fallback, false);
  // Reject a shadowed per-account denial before it can be approved.
  const draft = structuredClone(book);
  const app = draft.apps.find((a: { clientId: string }) => a.clientId === clientId);
  draft.rules.push(
    {
      id: "default",
      name: "开放登录",
      effect: "allow",
      include: ["everyone"],
      require: [],
      exclude: [],
    },
    {
      id: "individual",
      name: "暂停访问",
      effect: "deny",
      include: ["user:" + visitor.id],
      require: [],
      exclude: [],
    },
  );
  app.order = ["default", "individual"];
  const blocked = await request(
    publisher,
    "policies",
    "PUT",
    { book: draft, testVersion },
    confirmed(publisher, version),
  );
  assert.equal(blocked.status, 409);
  assert.equal((await blocked.json()).code, "policy_shadowed");
  row.fallback = true;
  row.minutes = 25;
  const publish = await authorize(publisher, "policies", "PUT", { book, testVersion }, version);
  assert.equal((await publish()).status, 200);
  assert.equal((await publish()).status, 200);
  const stale = await request(
    publisher,
    "policies",
    "PUT",
    { book, testVersion },
    confirmed(publisher, version),
  );
  assert.equal(stale.status, 412);
  const browser = agent(origin, server.handle);
  const login = await browser.visit(begin.url);
  const consent = await browser.submit(login, {
    action: "login",
    email: visitor.email,
    password: visitor.password,
  });
  const result = await rp.redeem(
    await browser.submit(consent, { action: "consent", accept: true }),
    begin.checks,
  );
  assert.equal(result.claims.sub, visitor.id);
  const access = (op: string, key: string, body: object) =>
    server.handle(
      new Request(`${serviceOrigin}/internal/v1/access/${op}`, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          authorization: `Bearer ${key}`,
        },
        body: JSON.stringify(body),
      }),
    );
  const admission = await access("exchange", client.service, {
    idToken: result.tokens.id_token,
  });
  assert.equal(admission.status, 201);
  const { accessId } = await admission.json();
  const check = () => access("check", client.service, { accessId });
  assert.equal((await check()).status, 200);
  // End one admission without invalidating the other device or revoking consent.
  const another = agent(origin, server.handle);
  const again = await rp.begin();
  const loginAgain = await another.submit(await another.visit(again.url), {
    action: "login",
    email: visitor.email,
    password: visitor.password,
  });
  assert.notEqual(loginAgain.pathname, "/consent");
  const second = await rp.redeem(loginAgain, again.checks);
  const extra = await access("exchange", client.service, {
    idToken: second.tokens.id_token,
  });
  assert.equal(extra.status, 201);
  const secondId = (await extra.json()).accessId;
  const closer = await operator("signout");
  await open(closer);
  const view = await (await request(closer, "policies")).json();
  const live = view.sessions
    .filter(
      (s: { clientId: string; userId: string }) =>
        s.clientId === clientId && s.userId === visitor.id,
    )
    .sort((a: { at: string }, b: { at: string }) => b.at.localeCompare(a.at));
  assert.equal(live.length, 2);
  assert.ok(!JSON.stringify(view).includes(secondId));
  const person = view.people.find((u: { id: string }) => u.id === visitor.id);
  const logout = await authorize(
    closer,
    endpoint + "/sessions/" + live[0].ref,
    "DELETE",
    undefined,
    person.version,
  );
  assert.equal((await logout()).status, 204);
  assert.equal((await logout()).status, 204);
  assert.equal((await access("check", client.service, { accessId: secondId })).status, 403);
  assert.equal((await check()).status, 200);
  const logoutNotices = await (await access("notices", client.service, { action: "claim" })).json();
  assert.equal(logoutNotices.items.length, 1);
  const [single] = logoutNotices.items;
  assert.equal(single.accessId, secondId);
  assert.equal(
    (
      await access("notices", client.service, {
        action: "ack",
        id: single.id,
        lease: single.lease,
      })
    ).status,
    204,
  );
  const nextLogin = await rp.begin();
  const reused = await another.visit(nextLogin.url);
  assert.notEqual(reused.pathname, "/consent");
  assert.ok(reused.searchParams.has("code"));
  const rotate = await authorize(rotateAdmin, `${endpoint}/rotate-secret`, "POST", undefined, 4);
  const pending = await rotate();
  assert.equal(pending.status, 202);
  const job = await pending.json();
  assert.equal((await check()).status, 200);
  assert.equal(
    (
      await request(
        admin,
        endpoint,
        "PATCH",
        { name: "Replaced" },
        {
          "idempotency-key": randomUUID(),
          "if-match": '"4"',
        },
      )
    ).status,
    409,
  );
  const output = join(root, "second.json");
  await database.pool.query(
    "ALTER TABLE audit_event ADD CONSTRAINT fail_delivery CHECK (reason <> 'confirmed') NOT VALID",
  );
  try {
    await assert.rejects(deliver(job.operationId, output, "issue"));
    const state = await request(rotateAdmin, `operations/${job.operationId}`);
    assert.equal((await state.json()).state, "unknown");
    assert.equal((await (await request(rotateAdmin, "overview")).json()).unknown, 1);
    assert.equal((await (await request(admin, "overview")).json()).unknown, 0);
    const uncertain = await (await request(rotateAdmin, "operations?state=unknown")).json();
    assert.deepEqual(
      uncertain.items.map((row: { id: string }) => row.id),
      [job.operationId],
    );
    assert.equal((await request(admin, `operations/${job.operationId}`)).status, 404);
    const handoff = await (await request(admin, endpoint)).json();
    assert.equal(handoff.lastRotationAt, null);
    assert.equal(handoff.requiresReadback, true);
    assert.equal(handoff.credentialIssue, undefined);
    assert.equal((await check()).status, 200);
    await assert.rejects(deliver(job.operationId, path, "reconcile"));
    await assert.rejects(deliver(job.operationId, join(root, "retry.json"), "issue"));
  } finally {
    await database.pool.query("ALTER TABLE audit_event DROP CONSTRAINT fail_delivery");
  }
  const [activated, checks] = await Promise.all([
    deliver(job.operationId, output, "reconcile"),
    Promise.all(Array.from({ length: 10 }, async () => (await check()).status)),
  ]);
  assert.equal(activated, "delivered");
  const rotated = await (await request(admin, endpoint)).json();
  assert.equal(rotated.lastRotationAt, new Date(rotated.lastRotationAt).toISOString());
  assert.equal(rotated.lastDeliveryAt, rotated.lastRotationAt);
  assert.equal((await (await request(rotateAdmin, "overview")).json()).unknown, 0);
  assert.ok(checks.every((status) => status === 200 || status === 401));
  assert.equal((await check()).status, 401);
  assert.equal(await deliver(job.operationId, output, "reconcile"), "already-done");
  const next = JSON.parse(await readFile(output, "utf8"));
  const progress = async () =>
    (await (await request(rotateAdmin, `operations/${job.operationId}`)).json()).notifications;
  assert.deepEqual(await progress(), {
    total: 1,
    pending: 1,
    failed: 0,
    confirmed: 0,
  });
  const [notice] = (await (await access("notices", next.serviceToken, { action: "claim" })).json())
    .items;
  assert.equal(notice.accessId, accessId);
  assert.equal(
    (
      await access("notices", next.serviceToken, {
        action: "ack",
        id: notice.id,
        lease: notice.lease,
      })
    ).status,
    204,
  );
  assert.deepEqual(await progress(), {
    total: 1,
    pending: 0,
    failed: 0,
    confirmed: 1,
  });
  assert.ok(stored.clientSecret !== next.clientSecret && stored.serviceToken !== next.serviceToken);
  assert.deepEqual(await (await rotate()).json(), job);
  const detail = await (await request(admin, endpoint)).text();
  assert.ok(!detail.includes(next.clientSecret) && !detail.includes(stored.serviceToken));
  const old = await rp.begin();
  const approval = await browser.visit(old.url);
  const redirect = await browser.submit(approval, {
    action: "consent",
    accept: true,
  });
  await assert.rejects(rp.redeem(redirect, old.checks));
  const replacement = await relyingParty(
    `${origin}/api/auth`,
    { ...client, secret: next.clientSecret },
    inProcess(server.handle),
  );
  const fresh = await replacement.begin();
  const callback2 = await browser.visit(fresh.url);
  const verified = await replacement.redeem(callback2, fresh.checks);
  assert.equal(verified.claims.sub, visitor.id);
  const responder = await operator("emergency");
  await open(responder);
  const revision = (await (await request(responder, endpoint)).json()).version;
  const rejected = await request(
    responder,
    endpoint,
    "PATCH",
    { scopes: ["openid"] },
    {
      "idempotency-key": randomUUID(),
      "if-match": `"${revision}"`,
    },
  );
  assert.equal(rejected.status, 400);
  // Drift must block admission and activation, never an emergency stop.
  await database.pool.query("UPDATE oauth_client SET scopes=ARRAY['openid'] WHERE client_id=$1", [
    clientId,
  ]);
  const stop = await authorize(responder, endpoint, "PATCH", { enabled: false }, revision);
  assert.equal((await stop()).status, 200);
  const stopped = await database.pool.query(
    "SELECT disabled, scopes FROM oauth_client WHERE client_id=$1",
    [clientId],
  );
  assert.deepEqual(stopped.rows[0], { disabled: true, scopes: ["openid"] });
  assert.equal(
    (
      await request(
        responder,
        endpoint,
        "PATCH",
        { enabled: true },
        {
          "idempotency-key": randomUUID(),
          "if-match": `"${revision + 1}"`,
        },
      )
    ).status,
    400,
  );
  const designer = await operator("iconeditor");
  await open(designer);
  const beforeIcon = await (await request(designer, endpoint)).json();
  const iconPixels = Buffer.alloc(4096, 128).toString("base64");
  const editIcon = await authorize(designer, endpoint, "PATCH", { iconPixels }, beforeIcon.version);
  assert.equal((await editIcon()).status, 200);
  const afterIcon = await (await request(designer, endpoint)).json();
  assert.equal(afterIcon.iconPixels, iconPixels);
  assert.equal(afterIcon.version, beforeIcon.version + 1);
  assert.equal(afterIcon.enabled, beforeIcon.enabled);
  assert.deepEqual(afterIcon.scopes, beforeIcon.scopes);
});
test("V10 · two concurrent demotions cannot retire the last recoverable administrator", async () => {
  const a = await operator("firstadmin"),
    b = await operator("secondadmin");
  await database.pool.query("delete from authority_admin where user_id not in ($1,$2)", [
    a.id,
    b.id,
  ]);
  await Promise.all([open(a), open(b)]);
  const drop = (subject: Member) =>
    authorize(
      subject,
      `users/${subject.id}/role`,
      "PATCH",
      { role: "authority_admin", granted: false },
      1,
    );
  const [dropA, dropB] = await Promise.all([drop(a), drop(b)]);
  const results = await Promise.all([dropA(), dropB()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409]);
  assert.equal(
    (await database.pool.query("select count(*) as n from authority_admin")).rows[0].n,
    "1",
  );
});
test("V10 · membership write, read-back and revocation remain distinct from administrator roles", async () => {
  const add = await operator("groupadd"),
    remove = await operator("groupremove");
  const subject = await operator("groupsubject", false);
  await Promise.all([open(add), open(remove)]);
  const path = `groups/report-managers/members/${subject.id}`;
  const detail = async () => (await request(add, `users/${subject.id}`)).json();
  const join = await authorize(add, path, "PUT", undefined, 1);
  assert.equal((await join()).status, 204);
  assert.equal((await join()).status, 204);
  const joined = await detail();
  assert.deepEqual(joined.groups, ["report-managers"]);
  assert.equal(joined.version, 2);
  assert.equal((await request(subject, "users")).status, 403);
  const drop = await authorize(remove, path, "DELETE", undefined, 2);
  assert.equal((await drop()).status, 204);
  assert.deepEqual((await detail()).groups, []);
  const removal = await (
    await request(remove, `audit?target=${subject.id}&action=member.remove`)
  ).json();
  assert.equal(removal.items[0].resource, "report-managers");
});
for (const mode of ["default", "restricted"]) {
  test(`V13 · preset drift during ${mode} delivery preserves the approval`, async (t) => {
    const apps = server.catalog;
    assert.ok(apps?.library);
    const application = `news-${mode}`;
    const callbacks = [`https://${application}.example.test/callback`];
    const preset = { ...apps.library, callbacks };
    apps[application] = preset;
    t.after(() => {
      delete apps[application];
    });
    t.mock.property(process, "env", {
      ...process.env,
      SEER_REGISTRATION_MODE: mode === "restricted" ? mode : "",
      SEER_ALLOWED_CALLBACKS: JSON.stringify(apps),
    });
    const admin = await operator(`news${mode}`);
    await open(admin);
    const create = await authorize(admin, "clients", "POST", {
      application,
      name: "News",
      redirectUris: callbacks,
      scopes: preset.scopes,
    });
    const { clientId, operationId } = await (await create()).json();
    const client = async () => (await request(admin, `clients/${clientId}`)).json();
    const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-preset-"));
    t.after(() => rm(dir, { recursive: true, force: true }));
    const issue = () =>
      deliverCredentials(server.db, operationId, join(dir, randomUUID()), "issue");
    delete apps[application];
    process.env.SEER_ALLOWED_CALLBACKS = JSON.stringify(apps);
    const drift = await client();
    assert.equal(drift.managed, false);
    assert.equal(drift.configured, false);
    assert.equal(drift.operationId, operationId);
    if (mode === "restricted") {
      await assert.rejects(issue(), /Approval invalidated/);
      assert.equal(drift.credentialIssue, "registration_changed");
      const setTarget = "update admin_operation set target=$1 where id=$2";
      await database.pool.query(setTarget, [clientId, operationId]);
      assert.equal((await client()).credentialIssue, "approval_changed");
      await database.pool.query(setTarget, [application, operationId]);
      apps[application] = preset;
      process.env.SEER_ALLOWED_CALLBACKS = JSON.stringify(apps);
      assert.equal((await client()).credentialIssue, undefined);
    } else {
      assert.equal(drift.credentialIssue, undefined);
    }
    assert.equal(await issue(), "delivered");
  });
}

test("V13 · expired delivery needs operator recovery and a fresh approval", async (t) => {
  const admin = await operator("expiredhandoff");
  await open(admin);
  const create = await authorize(admin, "clients", "POST", {
    application: "journal",
    name: "Journal",
    redirectUris: ["https://journal.example.test/auth/callback"],
    scopes: ["openid"],
  });
  const receipt = await (await create()).json();
  const client = async () => (await request(admin, `clients/${receipt.clientId}`)).json();
  assert.ok(Date.parse((await client()).approvalExpiresAt) > Date.now());
  await database.pool.query(
    "update admin_operation set expires_at=now()-interval '1 minute' where id=$1",
    [receipt.operationId],
  );
  const expired = await client();
  assert.equal(expired.credentialIssue, "approval_expired");
  assert.equal(expired.delivery, "pending");
  assert.equal(expired.canEnable, false);
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-expired-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const output = join(dir, "expired.json");
  await assert.rejects(
    deliverCredentials(server.db, receipt.operationId, output, "issue"),
    /Approval expired/,
  );
  assert.equal(
    await deliverCredentials(server.db, receipt.operationId, output, "abandon"),
    "abandoned",
  );
  const latest = await client();
  assert.equal(latest.enabled, false);
  assert.equal(latest.operationId, null);
  assert.equal(latest.approvalExpiresAt, undefined);
  assert.equal(latest.managed, true);
  assert.equal(latest.delivery, "external");
  assert.equal(latest.credentialIssue, "delivery_abandoned");
  const reviewer = await operator("freshhandoff");
  await open(reviewer);
  const replacement = await authorize(
    reviewer,
    `clients/${receipt.clientId}/rotate-secret`,
    "POST",
    undefined,
    latest.version,
  );
  const next = await (await replacement()).json();
  assert.equal(next.delivery, "pending");
  assert.notEqual(next.operationId, receipt.operationId);
  assert.equal((await client()).credentialIssue, undefined);
  assert.equal(
    await deliverCredentials(server.db, next.operationId, join(dir, "replacement.json"), "issue"),
    "delivered",
  );
  const delivered = await client();
  assert.equal(delivered.delivery, "ready");
  assert.equal(delivered.credentialIssue, undefined);
});

test("V13 · an approval cannot survive revocation and regrant of the administrator role", async (t) => {
  const admin = await operator("superseded");
  await open(admin);
  const create = await authorize(admin, "clients", "POST", {
    application: "reports",
    name: "Statistics",
    redirectUris: ["https://reports.example.test/oauth2/callback"],
    scopes: ["openid"],
  });
  const receipt = await (await create()).json();
  const before = await (await request(admin, `clients/${receipt.clientId}`)).json();
  assert.equal(before.operationId, receipt.operationId);
  assert.equal(before.requiresReadback, false);
  const reviewer = await operator("handoffreview");
  await open(reviewer);
  const client = async () => (await request(reviewer, `clients/${receipt.clientId}`)).json();
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-cancel-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const setDisabled = "update access_principal set disabled=$1 where user_id=$2";
  await database.pool.query(setDisabled, [true, admin.id]);
  assert.equal((await client()).credentialIssue, "approval_changed");
  await database.pool.query(setDisabled, [false, admin.id]);
  assert.equal((await client()).credentialIssue, undefined);
  await database.pool.query("delete from authority_admin where user_id=$1", [admin.id]);
  assert.equal((await client()).credentialIssue, "approval_changed");
  await server.db.insert(authorityAdmin).values({ userId: admin.id });
  assert.equal((await request(admin, "clients")).status, 403);
  assert.equal((await client()).credentialIssue, "approval_changed");
  const output = join(dir, "never.json");
  await assert.rejects(deliverCredentials(server.db, receipt.operationId, output, "issue"));
  assert.equal((await stat(output)).size, 0);
  assert.equal(
    await deliverCredentials(server.db, receipt.operationId, output, "abandon"),
    "abandoned",
  );
  const state = await database.pool.query("select enabled from client_policy where client_id=$1", [
    receipt.clientId,
  ]);
  assert.equal(state.rows[0].enabled, false);
  const { items } = await (await request(reviewer, "clients")).json();
  const abandoned = items.find((item: { id: string }) => item.id === receipt.clientId);
  assert.equal(abandoned.managed, false);
  assert.equal(abandoned.delivery, "external");
  assert.equal(abandoned.credentialIssue, "delivery_abandoned");
});

test("V14 · a stale tab cannot apply a profile edit to another account or a replacement session", async () => {
  const a = await registerUser(server, "accounttab");
  const b = await registerUser(server, "othertab");
  const snapshot = async (m: Member) => (await request(m, "/me/profile")).json();
  const edit = (m: Member, version: string) =>
    request(m, "/me/profile", "PATCH", { name: "Updated" }, { "if-match": `"${version}"` });
  const first = await snapshot(a);
  const second = await snapshot(b);
  assert.notEqual(first.context, second.context);
  assert.equal((await edit(b, first.version)).status, 412);
  assert.equal((await snapshot(b)).name, second.name);
  a.cookie = (await privateHeaders(server.auth, a.id)).get("cookie") ?? "";
  assert.equal((await edit(a, first.version)).status, 412);
  const fresh = await snapshot(a);
  assert.notEqual(first.context, fresh.context);
  assert.equal((await edit(a, fresh.version)).status, 200);
  assert.equal((await edit(a, fresh.version)).status, 412);
});

test("V13 · a hand-off cannot follow an unapproved change to the stored client revision", async (t) => {
  const admin = await operator("changedclient");
  await open(admin);
  const create = await authorize(admin, "clients", "POST", {
    application: "board",
    name: "Dashboard",
    redirectUris: ["https://board.example.test/auth/callback"],
    scopes: ["openid", "profile", "email", "groups"],
  });
  const receipt = await (await create()).json();
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-client-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  // A pre-approved hand-off cannot silently follow a changed revision.
  assert.equal(
    (
      await request(
        admin,
        `clients/${receipt.clientId}`,
        "PATCH",
        { name: "Invalid" },
        {
          "idempotency-key": randomUUID(),
          "if-match": '"1"',
        },
      )
    ).status,
    409,
  );
  await database.pool.query("update client_policy set version=version+1 where client_id=$1", [
    receipt.clientId,
  ]);
  const superseded = await (await request(admin, `clients/${receipt.clientId}`)).json();
  assert.equal(superseded.credentialIssue, "approval_changed");
  await assert.rejects(
    deliverCredentials(server.db, receipt.operationId, join(dir, "superseded.json"), "issue"),
    /Approval invalidated/,
  );

  assert.equal(
    await deliverCredentials(
      server.db,
      receipt.operationId,
      join(dir, "superseded.json"),
      "abandon",
    ),
    "abandoned",
  );
});

const confirmed = (admin: Member, version?: number) => ({
  "idempotency-key": randomUUID(),
  "x-seer-confirm": `recent.${formContexts.get(admin)}`,
  ...(version ? { "if-match": `"${version}"` } : {}),
});

test("W16/S16 · the console can copy an icon into a separate, disabled environment at creation", async (t) => {
  const admin = await operator("iconowner");
  await open(admin);
  const iconPixels = Buffer.alloc(4096, 128).toString("base64");
  const body = {
    application: "blog",
    name: "Blog",
    redirectUris: ["https://blog.example.test/callback"],
    iconPixels,
  };
  const create = (input: object) => request(admin, "clients", "POST", input, confirmed(admin));
  for (const invalid of [
    null,
    42,
    "AAAA",
    Buffer.alloc(4097).toString("base64"),
    `${iconPixels.slice(0, -3)}B==`, // Same decoded bytes, non-canonical padding bits.
  ]) {
    assert.equal((await create({ ...body, iconPixels: invalid })).status, 400);
  }
  assert.equal((await create({ ...body, enabled: true })).status, 400);
  const first = await create(body);
  assert.equal(first.status, 201);
  const original = `clients/${(await first.json()).clientId}`;
  const production = await (await request(admin, original)).json();
  assert.equal(production.iconPixels, iconPixels);

  const staging = {
    ...body,
    environment: "staging",
    redirectUris: ["https://staging.blog.example.test/callback"],
    iconPixels: production.iconPixels,
  };
  const unconfirmed = await request(admin, "clients", "POST", staging, {
    "idempotency-key": randomUUID(),
  });
  assert.equal((await unconfirmed.json()).code, "step_up_required");
  const response = await create(staging);
  assert.equal(response.status, 201);
  const receipt = await response.json();
  assert.equal(receipt.version, 1);
  assert.equal(receipt.enabled, false);
  assert.equal(receipt.delivery, "pending");
  assert.ok(!("iconPixels" in receipt));
  const endpoint = `clients/${receipt.clientId}`;
  const read = async () => (await request(admin, endpoint)).json();
  const pending = await read();
  assert.equal(pending.iconPixels, iconPixels);
  assert.equal(pending.version, 1);
  assert.equal(pending.managed, true);
  assert.equal(pending.configured, true);
  assert.equal(pending.enabled, false);
  const client = await database.pool.query(
    "select disabled, client_secret is null as unissued from oauth_client where client_id=$1",
    [receipt.clientId],
  );
  assert.deepEqual(client.rows[0], { disabled: true, unissued: true });
  const { book } = await published(server.db);
  const binding = book.apps.find((app) => app.clientId === receipt.clientId);
  assert.equal(binding?.fallback, false);
  assert.deepEqual(binding?.order, []);
  const audit = await database.pool.query("select * from audit_event where operation_id=$1", [
    receipt.operationId,
  ]);
  assert.ok(audit.rows.some((row) => row.action === "client.create"));
  assert.ok(!JSON.stringify(audit.rows).includes(iconPixels));
  const patch = (data: object) => request(admin, endpoint, "PATCH", data, confirmed(admin, 1));
  assert.equal((await patch({ iconPixels: null })).status, 409);
  assert.equal((await patch({ iconPixels, name: "Mixed" })).status, 400);

  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-icon-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(
    await deliverCredentials(server.db, receipt.operationId, join(dir, "app.json"), "issue"),
    "delivered",
  );
  const ready = await read();
  assert.equal(ready.iconPixels, iconPixels);
  assert.equal(ready.version, 2);
  assert.equal(ready.delivery, "ready");
  assert.equal(ready.enabled, false);
  const clear = await authorize(admin, endpoint, "PATCH", { iconPixels: null }, ready.version);
  assert.equal((await clear()).status, 200);
  assert.equal((await read()).iconPixels, null);
  assert.deepEqual(await (await request(admin, original)).json(), production);
});

test("V13 · recent management proof allows confirmed configuration, never secret rotation", async (t) => {
  const admin = await operator("configproof");
  await open(admin);
  const registration = {
    application: "editor",
    name: "Community",
    redirectUris: ["https://edit.example.test/auth/callback"],
    scopes: ["openid", "profile", "email"],
  };
  const legacy = { "idempotency-key": randomUUID() };
  const initial = await request(admin, "clients", "POST", registration, legacy);
  assert.equal((await initial.json()).code, "step_up_required");
  const challenged = await request(admin, "clients", "POST", registration, {
    ...legacy,
    "x-seer-confirm": "recent",
  });
  assert.equal(challenged.status, 403);
  const headers = confirmed(admin);
  const create = () => request(admin, "clients", "POST", registration, headers);
  const [first, duplicate] = await Promise.all([create(), create()]);
  assert.equal(first.status, 201);
  const receipt = await first.json();
  assert.deepEqual(await duplicate.json(), receipt);
  assert.equal(receipt.enabled, false);
  assert.equal(receipt.delivery, "pending");
  assert.equal(
    (await request(admin, "clients", "POST", { ...registration, name: "Changed" }, headers)).status,
    409,
  );
  const audit = await database.pool.query(
    "select count(*)::int as n from audit_event where operation_id=$1 and reason='recent_verification'",
    [receipt.operationId],
  );
  assert.equal(audit.rows[0].n, 1);
  const trail = await (await request(admin, `audit?target=${receipt.clientId}`)).json();
  assert.deepEqual(trail.items.map((row: { action: string }) => row.action).sort(), [
    "admin.proof",
    "client.create",
  ]);
  assert.ok(
    trail.items.every((row: { operationId: string }) => row.operationId === receipt.operationId),
  );
  const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-recent-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  assert.equal(
    await deliverCredentials(server.db, receipt.operationId, join(dir, "app.json"), "issue"),
    "delivered",
  );
  const endpoint = `clients/${receipt.clientId}`;
  const update = (version: number, patch: object) =>
    request(admin, endpoint, "PATCH", patch, confirmed(admin, version));
  assert.equal((await update(1, { enabled: true })).status, 412);
  assert.equal((await update(2, { enabled: true })).status, 200);
  assert.equal((await update(3, { name: "Community admin" })).status, 200);
  assert.equal((await update(4, { scopes: ["openid", "email", "profile"] })).status, 403);
  const rotate = await request(
    admin,
    `${endpoint}/rotate-secret`,
    "POST",
    undefined,
    confirmed(admin, 4),
  );
  assert.equal((await rotate.json()).code, "step_up_required");
  assert.equal((await update(4, { enabled: false })).status, 200);
});

test("V13 · fixed window expires, requires a new code, and ends with the management session", async () => {
  const admin = await operator("windowproof");
  const target = await operator("windowmember", false);
  await open(admin);
  const path = `groups/board-owners/members/${target.id}`;
  const stamp = async () =>
    (
      await database.pool.query("SELECT verified_at FROM admin_session WHERE user_id=$1", [
        admin.id,
      ])
    ).rows[0].verified_at?.getTime();
  const original = await stamp();
  assert.ok(original);
  assert.equal((await request(admin, path, "PUT", undefined, confirmed(admin, 1))).status, 204);
  assert.equal(await stamp(), original);
  await database.pool.query(
    "UPDATE admin_session SET created_at=now()-interval '12 minutes',verified_at=now()-interval '10 minutes' WHERE user_id=$1",
    [admin.id],
  );
  const old = await stamp();
  const headers = confirmed(admin, 2);
  const remove = () => request(admin, path, "DELETE", undefined, headers);
  const challenge = await (await remove()).json();
  assert.equal(challenge.code, "step_up_required");
  assert.equal(await stamp(), old);
  assert.equal(
    (
      await request(admin, "/step-up/verify", "POST", {
        challenge: challenge.challenge,
        code: code(admin, 1),
      })
    ).status,
    204,
  );
  assert.equal((await remove()).status, 204);
  const renewed = await stamp();
  assert.ok(renewed > old);
  assert.equal((await request(admin, path, "PUT", undefined, confirmed(admin, 3))).status, 204);
  assert.equal(await stamp(), renewed);
  const disable = await request(
    admin,
    `users/${target.id}`,
    "PATCH",
    {
      status: "disabled",
      reasonCode: "security_review",
    },
    confirmed(admin, 4),
  );
  assert.equal((await disable.json()).code, "step_up_required");
  assert.equal((await request(admin, "session", "DELETE")).status, 204);
  assert.equal((await request(admin, path, "DELETE", undefined, confirmed(admin, 4))).status, 403);
});

test("V13 · existing sessions, future timestamps and a different device cannot borrow verification", async () => {
  const admin = await operator("legacyproof");
  await open(admin);
  const make = () =>
    request(admin, "groups", "POST", { name: "Staff", key: "staff" }, confirmed(admin));
  for (const date of [null, new Date(Date.now() + 120_000)]) {
    await database.pool.query("UPDATE admin_session SET verified_at=$2 WHERE user_id=$1", [
      admin.id,
      date,
    ]);
    assert.equal((await (await make()).json()).code, "step_up_required");
  }
  const headers = confirmed(admin);
  const repair = () => request(admin, "groups", "POST", { name: "Repair", key: "repair" }, headers);
  const challenge = await (await repair()).json();
  assert.equal(challenge.code, "step_up_required");
  assert.equal(
    (
      await request(
        admin,
        "/step-up/verify",
        "POST",
        {
          challenge: challenge.challenge,
          code: code(admin, 1),
        },
        headers,
      )
    ).status,
    204,
  );
  assert.equal((await repair()).status, 201);
  assert.equal((await make()).status, 201);
  const proofCookie = admin.cookie.split("; ").find((s) => s.startsWith("__Host-seer.admin="));
  assert.ok(proofCookie);
  const newDevice = (await privateHeaders(server.auth, admin.id)).get("cookie");
  admin.cookie = `${newDevice}; ${proofCookie}`;
  assert.equal((await (await make()).json()).code, "admin_session_required");
});

test("V13 · a form cannot borrow the verification of a new administrator or a reopened session", async () => {
  const owner = await operator("former");
  const other = await operator("newer");
  const originalDevice = owner.cookie;
  await open(owner);
  await open(other);
  const stale = confirmed(owner);
  const body = { key: "bound-form", name: "Bound form" };
  const submit = (user: Member, headers = stale) => request(user, "groups", "POST", body, headers);
  const info = await (await request(owner, "session")).json();
  assert.equal(info.formContext, formContexts.get(owner));
  assert.equal((await (await submit(other)).json()).code, "admin_session_changed");
  assert.equal(
    (await (await submit(other, { ...confirmed(other), "x-seer-confirm": "recent" })).json()).code,
    "step_up_required",
  );
  owner.cookie = originalDevice;
  await open(owner, 1);
  assert.notEqual(formContexts.get(owner), info.formContext);
  assert.equal((await (await submit(owner)).json()).code, "admin_session_changed");
  assert.equal((await submit(owner, confirmed(owner))).status, 201);
});

test("V13 · expiration while waiting for a write rolls back instead of returning unavailable", async (t) => {
  const admin = await operator("lockedform");
  await open(admin);
  const lock = await database.pool.connect();
  const body = { key: "lock-expiry", name: "Test locked form" };
  const headers = confirmed(admin);
  const change = () => request(admin, "groups", "POST", body, headers);
  let response: Promise<Response>;
  try {
    await lock.query("begin");
    await lock.query("lock table access_group in share mode");
    response = change();
    const deadline = Date.now() + 5000;
    while (
      !(
        await lock.query(
          "select 1 from pg_locks where relation='access_group'::regclass and not granted",
        )
      ).rowCount
    ) {
      assert.ok(Date.now() < deadline, "Expected the write to reach the group lock");
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    const later = Date.now() + 11 * 60_000;
    t.mock.method(Date, "now", () => later);
  } finally {
    await lock.query("rollback");
    lock.release();
  }
  const expired = await response;
  assert.equal(expired.status, 403);
  assert.equal((await expired.json()).code, "challenge_expired");
  t.mock.restoreAll();
  assert.equal((await change()).status, 201);
});

test("A0 · password and TOTP create only a private, device-bound management session", async () => {
  const admin = await operator("consolelogin");
  const visitor = await registerUser(server, "personallogin");
  const observer = await operator("consoleobserver");
  await open(observer);
  const dashboard = async () => {
    const response = await (await request(observer, "overview")).json();
    return {
      logins: response.daily.reduce((n: number, day: { allowed: number }) => n + day.allowed, 0),
      failures: response.failures,
    };
  };
  const before = await dashboard();
  // Entering the console from an existing center session is only a step-up.
  assert.equal((await (await request(observer, `users/${observer.id}`)).json()).lastLoginAt, null);
  const browser = { ...admin, cookie: "" };
  const input = { identifier: admin.email, password: admin.password };
  const begin = () => request(browser, "session/login", "POST", input);
  assert.equal(
    (
      await request(browser, "session/login", "POST", input, {
        "x-seer-private-ingress": "invalid",
      })
    ).status,
    404,
  );
  assert.equal(
    (
      await request(browser, "session/login", "POST", input, {
        origin: "https://unknown.test",
      })
    ).status,
    403,
  );
  assert.equal(
    (
      await request(browser, "session/login", "POST", {
        ...input,
        password: "wrong",
      })
    ).status,
    401,
  );
  assert.equal(
    (
      await request(browser, "session/login", "POST", {
        identifier: visitor.email,
        password: visitor.password,
      })
    ).status,
    401,
  );
  const start = await begin();
  assert.equal(start.status, 202);
  const { ticket, challenge } = await start.json();
  assert.equal(challenge, "totp");
  const body = { ticket, code: code(admin) };
  const verify = () => request(browser, "session/verify", "POST", body);
  assert.equal((await verify()).status, 403);
  browser.cookie = sessionCookie(start.headers);
  assert.equal((await request(browser, "overview")).status, 401);
  assert.equal(
    (
      await request(browser, "session/verify", "POST", {
        ...body,
        ticket: "a".repeat(24),
      })
    ).status,
    403,
  );
  const pair = await Promise.all([verify(), verify()]);
  assert.deepEqual(pair.map((r) => r.status).sort(), [200, 403]);
  const opened = pair.find((r) => r.ok);
  assert.ok(opened);
  const info = await opened.json();
  assert.equal(info.userId, admin.id);
  const loginMethods = await database.pool.query(
    "SELECT method FROM login_source JOIN session ON session.id=login_source.session_id WHERE session.user_id=$1",
    [admin.id],
  );
  assert.deepEqual(loginMethods.rows, [{ method: "password" }]);
  assert.ok(Date.parse(info.verifiedAt) <= Date.now());
  assert.equal((await verify()).status, 403);
  const cookies = opened.headers.getSetCookie().filter((cookie) => !cookie.includes("Max-Age=0"));
  assert.equal(cookies.length, 2);
  for (const line of cookies) {
    assert.match(line, /^__Host-seer\.admin(?:-device)?=/);
    assert.match(line, /HttpOnly; Path=\/; SameSite=Strict/);
    browser.cookie = line.split(";")[0] ?? "";
    assert.ok(!(await request(browser, "users")).ok);
  }
  browser.cookie = sessionCookie(opened.headers);
  assert.equal((await request(browser, "/me/profile")).status, 401);
  assert.equal((await request(browser, "session")).status, 200);
  assert.equal(
    (
      await (
        await request(browser, "session", "GET", undefined, {
          cookie: `${visitor.cookie}; ${browser.cookie}`,
        })
      ).json()
    ).userId,
    admin.id,
  );
  assert.equal(
    (
      await request(browser, "users", "GET", undefined, {
        "x-seer-private-ingress": "",
      })
    ).status,
    404,
  );
  const history = await (
    await request(browser, `audit?actor=${admin.id}&action=admin.session&decision=allowed`)
  ).json();
  assert.equal(history.total, 1);
  assert.equal(history.items[0].resource, "console");
  const detail = await (await request(browser, `users/${admin.id}`)).json();
  assert.equal(detail.lastLoginAt, history.items[0].at);
  assert.equal(detail.lastLoginAt, new Date(detail.lastLoginAt).toISOString());
  // Reusing this login code on the older center session is also rejected.
  assert.equal((await request(admin, "session", "POST", { code: body.code })).status, 403);
  const after = await dashboard();
  assert.equal(after.logins, before.logins + 1);
  assert.ok(after.failures >= before.failures + 2);
  assert.deepEqual(await dashboard(), after);
  formContexts.set(browser, info.formContext);
  const create = await request(
    browser,
    "groups",
    "POST",
    { name: "Reviewers", key: "a0-reviewers" },
    confirmed(browser),
  );
  assert.equal(create.status, 201);
  const path = `users/${visitor.id}`;
  const disable = await authorize(
    browser,
    path,
    "PATCH",
    { status: "disabled", reasonCode: "security_review" },
    1,
  );
  assert.equal((await disable()).status, 200);
  const session = await (await request(browser, "session")).json();
  assert.equal(session.verifiedAt, info.verifiedAt);
  assert.equal((await request(browser, "session", "DELETE")).status, 204);
  assert.ok(!(await request(browser, "session")).ok);
  assert.equal((await request(admin, "/me/profile")).status, 200);
});

test("A0 · a console challenge cannot survive role changes, replacement or a failed verification", async () => {
  const admin = await operator("consoleproof");
  const login = async () => {
    const response = await request(admin, "session/login", "POST", {
      identifier: admin.email,
      password: admin.password,
    });
    assert.equal(response.status, 202);
    const { ticket } = await response.json();
    const cookie = sessionCookie(response.headers);
    return (otp = code(admin)) =>
      request(admin, "session/verify", "POST", { ticket, code: otp }, { cookie });
  };
  const replaced = await login();
  const stale = await login();
  assert.equal((await replaced()).status, 403);
  await database.pool.query(
    "update authority_admin set revision=gen_random_uuid()::text where user_id=$1",
    [admin.id],
  );
  assert.equal((await stale()).status, 403);
  const rejected = await login();
  const wrong = Array.from({ length: 6 }, (_, i) => String(i).padStart(6, "0")).find(
    (candidate) => ![-2, -1, 0, 1, 2].some((n) => code(admin, n) === candidate),
  );
  assert.ok(wrong);
  assert.equal((await rejected(wrong)).status, 403);
  assert.equal((await rejected()).status, 403);
  const expired = await login();
  await database.pool.query(
    "update verification set expires_at=(now() at time zone 'UTC')-interval '1 second' where identifier like 'seer.admin-login.%'",
  );
  assert.equal((await expired()).status, 403);
  assert.equal(
    (await database.pool.query("select id from admin_session where user_id=$1", [admin.id]))
      .rowCount,
    0,
  );
  const opened = await (await login())();
  assert.equal(opened.status, 200);
  const browser = { ...admin, cookie: sessionCookie(opened.headers) };
  await database.pool.query(
    "update admin_session set last_active=now()-interval '30 minutes' where user_id=$1",
    [admin.id],
  );
  const closed = await request(browser, "session");
  assert.equal(closed.status, 401);
  assert.equal((await closed.json()).code, "login_required");
  assert.equal((await request(admin, "/me/profile")).status, 200);
});

test("A1–A3 · MFA, activity and group filters use real factors; placeholder email is not searchable", async () => {
  const admin = await operator("directoryreview");
  const suspended = await operator("suspendedfactor");
  const subject = await registerUser(server, "githubmember", {
    group: "report-managers",
  });
  await open(admin);
  const address = placeholderEmail(subject.id);
  await database.pool.query(
    'update "user" set email=$1,email_verified=false,username=$2 where id=$3',
    [address, "github.member", subject.id],
  );
  await database.pool.query(
    "update account set provider_id='github',account_id='918282',password=null where user_id=$1",
    [subject.id],
  );
  await database.pool.query("update two_factor set verified=false where user_id=$1", [
    suspended.id,
  ]);
  const before = new Date(Date.now() - 2000).toISOString();
  await record(server.db, {
    action: "login",
    actor: subject.id,
    target: subject.id,
    decision: "allowed",
    reason: "signed_in",
  });
  await record(server.db, {
    action: "login",
    target: subject.id,
    decision: "denied",
    reason: "invalid_credentials",
  });
  const search = async (body: object) => {
    const response = await request(admin, "users/search", "POST", body);
    assert.equal(response.status, 200);
    return response.json();
  };
  const list = await search({
    q: "github.member",
    role: "member",
    mfa: "disabled",
    group: "report-managers",
    since: before,
    status: "active",
  });
  assert.equal(list.total, 1);
  assert.equal(list.items[0].email, null);
  assert.equal(list.items[0].emailVerified, false);
  assert.deepEqual(list.items[0].groups, ["report-managers"]);
  assert.ok(Date.parse(list.items[0].lastLoginAt) >= Date.parse(before));
  assert.equal((await search({ q: address })).total, 0);
  assert.equal((await search({ q: ".invalid" })).total, 0);
  assert.equal(
    (
      await search({
        q: "github.member",
        since: new Date(Date.now() + 3600000).toISOString(),
      })
    ).total,
    0,
  );
  assert.equal((await request(admin, "users?q=ignored")).status, 400);
  assert.equal((await request(admin, "users?mfa=unknown")).status, 400);
  const detail = await (await request(admin, `users/${subject.id}`)).json();
  assert.equal(detail.hasPassword, false);
  assert.equal(detail.github, true);
  assert.equal(detail.passkeys, 0);
  assert.equal(detail.email, null);
  assert.equal(detail.emailVerified, false);
  assert.ok(!JSON.stringify(detail).includes(address));
  assert.equal(
    (
      await request(admin, "session/login", "POST", {
        identifier: address,
        password: "unavailable",
      })
    ).status,
    400,
  );
  // A stale flag on an internal address is never a verified contact claim.
  await database.pool.query('update "user" set email_verified=true where id=$1', [subject.id]);
  const stale = await (await request(admin, `users/${subject.id}`)).json();
  assert.equal(stale.email, null);
  assert.equal(stale.emailVerified, false);
  const overview = await (await request(admin, "overview")).json();
  const missing = await search({ role: "authority_admin", mfa: "disabled" });
  assert.equal(overview.missingMfa, missing.total);
  assert.ok(missing.items.some((row: { id: string }) => row.id === suspended.id));
  assert.equal(overview.daily.length, 7);
  assert.ok(overview.daily.some((day: { allowed: number }) => day.allowed >= 1));
  assert.ok(overview.failures >= 1);
  assert.equal(overview.recent[0].targetName, subject.name);
  const [enabled] = (await search({ role: "authority_admin", mfa: "enabled", q: admin.name }))
    .items;
  assert.equal(enabled.id, admin.id);
  assert.equal(
    (
      await request(
        admin,
        `users/${subject.id}/role`,
        "PATCH",
        { role: "authority_admin", granted: true },
        confirmed(admin, 1),
      )
    ).status,
    409,
  );
});

test("A4 · replacing groups is atomic, versioned and auditable, including new and empty groups", async () => {
  const admin = await operator("multiowner");
  const remover = await operator("multiremover");
  const member = await registerUser(server, "multitarget", {
    group: "report-managers",
  });
  await open(admin);
  await open(remover);
  const path = `users/${member.id}/groups`;
  const key = "project-readers";
  assert.equal(
    (await request(admin, "groups", "POST", { key, name: "Project readers" }, confirmed(admin)))
      .status,
    201,
  );
  const groups = await (await request(admin, "groups")).json();
  const custom = groups.items.find((row: { key: string }) => row.key === key);
  assert.deepEqual(custom.clients, []);
  const put = (groups: string[]) => request(admin, path, "PUT", { groups }, confirmed(admin, 1));
  assert.equal((await put([key, "nonexistent"])).status, 404);
  assert.equal((await put([key, key])).status, 400);
  assert.equal((await put(["report-managers"])).status, 409);
  const body = { groups: [key, "board-owners"] };
  assert.equal((await (await put(body.groups)).json()).code, "step_up_required");
  const update = await authorize(admin, path, "PUT", body, 1);
  const detail = async () => (await request(admin, `users/${member.id}`)).json();
  await database.pool.query(
    "alter table audit_event add constraint stop_multi check (action <> 'member.update') not valid",
  );
  try {
    assert.equal((await update()).status, 503);
    assert.deepEqual((await detail()).groups, ["report-managers"]);
    assert.equal((await detail()).version, 1);
  } finally {
    await database.pool.query("alter table audit_event drop constraint stop_multi");
  }
  const receipt = await (await update()).json();
  assert.equal(receipt.version, 2);
  assert.deepEqual(receipt.groups, ["board-owners", key]);
  assert.deepEqual(await (await update()).json(), receipt);
  assert.equal((await detail()).admin, false);
  assert.equal((await put([])).status, 412);
  const trail = await (await request(admin, `audit?operationId=${receipt.operationId}`)).json();
  assert.deepEqual(trail.items.map((event: { action: string }) => event.action).sort(), [
    "member.add",
    "member.add",
    "member.remove",
    "member.update",
  ]);
  assert.ok(
    trail.items.some((event: { resourceName: string }) => event.resourceName === "Project readers"),
  );
  const result = await (
    await request(admin, "users/search", "POST", { q: member.name, group: key })
  ).json();
  assert.equal(result.total, 1);
  const drop = await authorize(remover, path, "PUT", { groups: [] }, 2);
  assert.equal((await drop()).status, 200);
  assert.deepEqual((await detail()).groups, []);
});

test("A3 · terminating all devices consumes a fresh proof and never grants a self-logout shortcut", async () => {
  const admin = await operator("alloperator");
  const target = await operator("allsubject");
  await open(admin);
  await open(target);
  await privateHeaders(server.auth, target.id);
  const path = `users/${target.id}/sessions`;
  const active = async () => (await (await request(admin, path)).json()).items;
  assert.ok((await active()).length >= 2);
  assert.equal(
    (await request(admin, `users/${admin.id}/sessions`, "DELETE", undefined, confirmed(admin, 1)))
      .status,
    400,
  );
  const challenge = await request(admin, path, "DELETE", undefined, confirmed(admin, 1));
  assert.equal((await challenge.json()).code, "step_up_required");
  const revoke = await authorize(admin, path, "DELETE", undefined, 1);
  const response = await revoke();
  assert.equal(response.status, 202);
  const receipt = await response.json();
  assert.equal(receipt.applicationLogout, "unconfirmed");
  assert.equal(receipt.version, 2);
  assert.deepEqual(await (await revoke()).json(), receipt);
  assert.deepEqual(await active(), []);
  const trail = await (await request(admin, `audit?operationId=${receipt.operationId}`)).json();
  assert.equal(trail.total, 1);
  assert.equal(trail.items[0].action, "session.revoke");
  assert.equal(trail.items[0].resource, "all");
  assert.equal(trail.items[0].target, target.id);
  assert.equal((await request(target, "users")).status, 401);
  assert.equal((await request(admin, path, "DELETE", undefined, confirmed(admin, 2))).status, 404);
});

test("A7/A8 · searchable audit, owner-only operation history and retrying just the failed notice", async () => {
  const admin = await operator("noticereview");
  const other = await operator("othernotice");
  await open(admin);
  await open(other);
  const submit = async (key: string) =>
    (
      await request(admin, "groups", "POST", { key, name: `Notify ${key}` }, confirmed(admin))
    ).json();
  const first = await submit("notice-one");
  const second = await submit("notice-two");
  const pending = await request(
    admin,
    "groups",
    "POST",
    { key: "unsubmitted", name: "Not yet" },
    { "idempotency-key": randomUUID() },
  );
  assert.equal((await pending.json()).code, "step_up_required");
  assert.equal((await request(admin, "operations?state=challenge")).status, 400);
  const old = await (await request(admin, "deliveries")).json();
  const id = randomUUID();
  const clientId = "notice-client";
  const common = { clientId, operationId: first.operationId };
  await server.db.insert(outbox).values([
    { ...common, id, accessId: randomUUID(), state: "failed", attempts: 6 },
    {
      ...common,
      id: randomUUID(),
      accessId: randomUUID(),
      state: "sent",
      sentAt: new Date(),
    },
    {
      ...common,
      id: randomUUID(),
      accessId: randomUUID(),
      state: "leased",
      lease: randomUUID(),
    },
    { ...common, id: randomUUID(), accessId: randomUUID(), state: "ready" },
    {
      ...common,
      id: randomUUID(),
      accessId: randomUUID(),
      state: "sent",
      createdAt: new Date(Date.now() - 25 * 3600_000),
    },
  ]);
  const list = await (await request(admin, "operations?state=done&limit=1")).json();
  assert.equal(list.total, 2);
  assert.equal(list.items[0].id, second.operationId);
  const rest = await (
    await request(admin, `operations?state=done&limit=1&cursor=${list.nextCursor}`)
  ).json();
  assert.equal(rest.total, 2);
  assert.equal(rest.items[0].id, first.operationId);
  assert.equal(rest.nextCursor, null);
  const counts = { total: 5, confirmed: 2, pending: 2, failed: 1 };
  assert.deepEqual(rest.items[0].notifications, counts);
  const receipt = async () =>
    (await (await request(admin, `operations/${first.operationId}`)).json()).notifications;
  assert.deepEqual(await receipt(), counts);
  assert.equal((await (await request(other, "operations")).json()).total, 0);
  assert.equal((await request(other, `operations?cursor=${list.nextCursor}`)).status, 400);
  assert.equal((await request(other, `operations/${first.operationId}`)).status, 404);
  const overview = async () => (await request(admin, "overview")).json();
  const tasks = await overview();
  assert.ok(
    tasks.failedClients.some(
      (row: { clientId: string; count: number }) => row.clientId === clientId && row.count === 1,
    ),
  );
  const delivery = await (await request(admin, "deliveries")).json();
  assert.equal(delivery.notifications.total, old.notifications.total + 4);
  assert.equal(delivery.notifications.failed, old.notifications.failed + 1);
  assert.equal(delivery.notifications.pending, old.notifications.pending + 2);
  assert.equal(delivery.notifications.confirmed, old.notifications.confirmed + 1);
  const item = delivery.items.find((row: { id: string }) => row.id === id);
  assert.equal(item.operationId, first.operationId);
  assert.ok(!("accessId" in item));
  assert.ok(!("lease" in item));
  const activity = async () =>
    (
      await database.pool.query("select last_active from admin_session where user_id=$1", [
        admin.id,
      ])
    ).rows[0].last_active.getTime();
  const seen = await activity();
  const audit = async (body: object) => (await request(admin, "audit/search", "POST", body)).json();
  const filter = {
    q: "Notify notice-",
    actor: admin.id,
    action: "group.create",
    limit: 1,
  };
  const events = await audit(filter);
  assert.equal(events.total, 2);
  assert.equal(events.items[0].actorName, admin.name);
  assert.equal(events.items[0].targetName, "Notify notice-two");
  const previous = await audit({ ...filter, cursor: events.nextCursor });
  assert.equal(previous.total, 2);
  assert.equal(previous.items[0].targetName, "Notify notice-one");
  assert.equal(previous.nextCursor, null);
  assert.equal((await audit({ q: "noticereview", operationId: first.operationId })).total, 2);
  assert.equal((await audit({ q: "Notify %" })).total, 0);
  assert.equal((await request(admin, "audit?q=search")).status, 400);
  assert.equal(
    (
      await request(admin, "audit/search", "POST", {
        actor: admin.id,
        secret: true,
      })
    ).status,
    400,
  );
  assert.equal(await activity(), seen);
  const retry = await authorize(admin, `deliveries/${id}/retry`, "POST", undefined, item.version);
  const result = await retry();
  assert.equal(result.status, 202);
  assert.deepEqual(await (await retry()).json(), await result.json());
  assert.deepEqual(await receipt(), { ...counts, pending: 3, failed: 0 });
  assert.equal((await overview()).failed, tasks.failed - 1);
  const row = (
    await database.pool.query("select state,attempts,version from revocation_outbox where id=$1", [
      id,
    ])
  ).rows[0];
  assert.deepEqual(row, {
    state: "ready",
    attempts: 0,
    version: item.version + 1,
  });
});

test("Member expiry requires proof, excludes expired accounts, permits explicit rejoin", async () => {
  const operatorA = await operator("termadd"),
    operatorB = await operator("termchange"),
    operatorC = await operator("termrenew");
  const subject = await operator("termuser", false);
  await Promise.all([open(operatorA), open(operatorB), open(operatorC)]);
  const path = `groups/report-managers/members/${subject.id}`;
  const join = await authorize(operatorA, path, "PUT", undefined, 1);
  assert.equal((await join()).status, 204);
  const until = new Date(Date.now() + 3600_000).toISOString();
  const update = await authorize(operatorB, path, "PATCH", { until, note: "Temporary access" }, 2);
  assert.equal((await update()).status, 204);
  const details = async () => (await request(operatorB, `users/${subject.id}`)).json();
  assert.equal((await details()).version, 3);
  const list = async () => (await request(operatorB, "users?group=report-managers")).json();
  const row = (await list()).items.find((x: { id: string }) => x.id === subject.id);
  assert.equal(row.expirations["report-managers"].note, "Temporary access");
  assert.deepEqual(await groupsOf(server.db, subject.id), ["report-managers"]);
  await database.pool.query(
    "update membership set expires_at=now()-interval '1s' where user_id=$1",
    [subject.id],
  );
  assert.deepEqual(await groupsOf(server.db, subject.id), []);
  assert.deepEqual((await details()).groups, []);
  assert.equal(
    (await list()).items.some((x: { id: string }) => x.id === subject.id),
    false,
  );
  const renew = await authorize(operatorC, path, "PUT", undefined, 3);
  assert.equal((await renew()).status, 204);
  assert.deepEqual((await details()).groups, ["report-managers"]);
});
