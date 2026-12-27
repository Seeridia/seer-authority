import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import test from "node:test";
import { membershipReview } from "@/lib/membership";
import {
  type Application,
  type Book,
  baseline,
  confirmed,
  type Subject,
  type TestCase,
} from "@/lib/policy";
import { eligible } from "@/server/access/eligibility";
import { updateMemberships } from "@/server/access/revocation";
import { groupsOf, published } from "@/server/access/rules";
import { createAuthority } from "@/server/authority";
import {
  accessTests,
  authorityAdmin,
  directoryGroup,
  membership,
  publishedAccess,
} from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { database, internal, origin } from "./support/authority";
import { registerClient, registerUser, sessionCookie } from "./support/fixtures";

test("member preview uses saved evidence and lets unrelated failures and legitimate access changes through", () => {
  const app: Application = {
    id: "reader",
    name: "Reader",
    enabled: true,
    private: true,
    managed: false,
    group: null,
    redirects: [],
  };
  const person: Subject = {
    id: "user",
    name: "陈雨",
    groups: [],
    mfa: true,
    disabled: false,
    emailVerified: true,
  };
  const book: Book = {
    apps: [{ ...baseline(app), order: ["allow", "deny"] }],
    sets: [{ id: "team", name: "团队", members: ["group:members"] }],
    rules: [
      {
        id: "allow",
        name: "允许团队",
        effect: "allow",
        include: ["set:team"],
        require: [],
        exclude: [],
      },
      {
        id: "deny",
        name: "其他人",
        effect: "deny",
        include: ["everyone"],
        require: [],
        exclude: [],
      },
    ],
  };
  const check: TestCase = {
    ...confirmed,
    id: "case",
    name: "受限访问",
    userId: person.id,
    clientId: app.id,
    expected: "deny",
  };
  const preview = (tests: TestCase[]) => membershipReview(book, [app], person, ["members"], tests);
  const safe = preview([
    { ...check, network: "public" },
    { ...check, id: "old", network: "public", expected: "allow" },
    { ...check, id: "unrelated", userId: "another" },
  ]);
  assert.equal(safe.rows[0]?.gained, true);
  assert.equal(safe.conflict, undefined);
  assert.deepEqual(
    safe.results.map((t) => [t.verdict, t.passed, t.failedNow]),
    [
      ["deny", true, false],
      ["deny", false, false],
    ],
  );
  const impact = preview([check]);
  assert.equal(impact.conflict, "regression_failed");
  assert.equal(impact.results[0]?.reason, "允许团队");
  assert.deepEqual(person.groups, []);
});

test("membership checks precede approval for single changes and atomic replacements", async () => {
  const ingress = randomBytes(32).toString("hex");
  const server = createAuthority(database.pool, {
    origin,
    serviceOrigin: internal,
    privateIngressKey: ingress,
    secret: randomBytes(32).toString("hex"),
  });
  const admin = await registerUser(server, "memberadmin", { totp: true });
  const person = await registerUser(server, "blockedmember");
  const other = await registerUser(server, "testedmember");
  const client = await registerClient(server, person, "reader", "https://members.test");
  const { db } = server;
  await db.insert(authorityAdmin).values({ userId: admin.id });
  await db.insert(directoryGroup).values([
    { key: "members", name: "成员" },
    { key: "hold", name: "暂停" },
  ]);
  const { book, version } = await published(db);
  const binding = book.apps.find((a) => a.clientId === client.id);
  assert.ok(binding);
  binding.order = ["team", "individual"];
  binding.fallback = false;
  book.rules.push(
    {
      id: "team",
      name: "允许成员",
      effect: "allow",
      include: ["group:members"],
      require: [],
      exclude: ["group:hold"],
    },
    {
      id: "individual",
      name: "阻止个人",
      effect: "deny",
      include: [`user:${person.id}`],
      require: [],
      exclude: [],
    },
  );
  await db
    .insert(publishedAccess)
    .values({ version: version + 1, actor: admin.id, document: book });
  let cookie = (await privateHeaders(server.auth, admin.id)).get("cookie") ?? "";
  let form = "";
  function request(path: string, method: string, body?: object, revision = 1, key = randomUUID()) {
    return server.handle(
      new Request(`${origin}/api/v1/admin/${path}`, {
        method,
        headers: {
          cookie,
          origin,
          "content-type": "application/json",
          "x-seer-private-ingress": ingress,
          ...(form
            ? {
                "x-seer-confirm": `recent.${form}`,
                "idempotency-key": key,
                "if-match": `"${revision}"`,
              }
            : {}),
        },
        body: body && JSON.stringify(body),
      }),
    );
  }
  const login = await request("session", "POST", { code: admin.totp?.generate() });
  assert.equal(login.status, 200);
  cookie += `; ${sessionCookie(login.headers)}`;
  form = (await login.json()).formContext;
  const single = (id: string) => `groups/members/members/${id}`;
  const replace = (id: string) => `users/${id}/groups`;
  async function blocked(response: Response, code: string) {
    assert.equal(response.status, 409);
    assert.equal((await response.json()).code, code);
  }
  const snapshot = await (await request("policies", "GET")).json();
  const target = snapshot.people.find((p: { id: string }) => p.id === person.id);
  const impact = membershipReview(snapshot.book, snapshot.apps, target, ["members"], []);
  const row = impact.rows.find((r) => r.app.id === client.id);
  assert.equal(row?.before.verdict, "deny");
  assert.equal(row?.after.verdict, "allow");
  assert.equal(row?.after.reason, "允许成员");
  assert.equal(impact.conflict, "policy_shadowed");
  await blocked(await request(single(person.id), "PUT"), "policy_shadowed");
  await blocked(
    await request(replace(person.id), "PUT", { groups: ["members"] }),
    "policy_shadowed",
  );
  await assert.rejects(server.setMembership(person.id, "members", true), /policy_shadowed/);
  assert.deepEqual(await groupsOf(db, person.id), []);

  // Joining both groups in one operation never grants access, even transiently.
  const safe = await request(replace(person.id), "PUT", { groups: ["members", "hold"] });
  assert.equal((await safe.json()).code, "step_up_required");
  const key = randomUUID();
  const resend = () => request(replace(other.id), "PUT", { groups: ["members"] }, 1, key);
  const challenge = await (await resend()).json();
  assert.equal(challenge.code, "step_up_required");
  const verify = await request("step-up/verify", "POST", {
    challenge: challenge.challenge,
    code: admin.totp?.generate({ timestamp: Date.now() + 30000 }),
  });
  assert.equal(verify.status, 204);
  // A test was saved after the first check, while approval was in flight.
  await db.insert(accessTests).values({
    key: "suite",
    version: 2,
    cases: [
      {
        id: "check",
        name: "保持阻止",
        clientId: client.id,
        userId: other.id,
        ...confirmed,
        expected: "deny",
      },
    ],
  });
  await blocked(await resend(), "regression_failed");
  await blocked(await request(single(other.id), "PUT"), "regression_failed");
  await blocked(
    await request(replace(other.id), "PUT", { groups: ["members"] }),
    "regression_failed",
  );
  assert.deepEqual(await groupsOf(db, other.id), []);
  const hold = `groups/hold/members/${person.id}`;
  assert.equal((await request(hold, "PUT")).status, 204);
  assert.equal((await request(single(person.id), "PUT", undefined, 2)).status, 204);
  await blocked(await request(hold, "DELETE", undefined, 3), "policy_shadowed");
  assert.deepEqual((await groupsOf(db, person.id)).sort(), ["hold", "members"]);
  assert.equal((await (await request(`users/${person.id}`, "GET")).json()).version, 3);
  await updateMemberships(db, other.id, [
    { group: "members", present: true },
    { group: "hold", present: true },
  ]);
  assert.deepEqual((await groupsOf(db, other.id)).sort(), ["hold", "members"]);
  await assert.rejects(server.setMembership(other.id, "hold", false), /regression_failed/);
});

test("Only membership expiry that changes the decision bounds application access", async () => {
  const server = createAuthority(database.pool, {
    origin,
    serviceOrigin: internal,
    secret: randomBytes(32).toString("hex"),
  });
  const owner = await registerUser(server, "expiryreader");
  const login = await server.auth.api.getSession({
    headers: new Headers({ cookie: owner.cookie }),
  });
  assert.ok(login);
  const client = await registerClient(server, owner, "reader", "https://expiry.test");
  const { book, version } = await published(server.db);
  const rule = book.apps.find((a) => a.clientId === client.id);
  assert.ok(rule);
  rule.order = ["limited-time"];
  rule.fallback = false;
  book.rules.push({
    id: "limited-time",
    name: "临时访问",
    effect: "allow",
    include: ["group:first", "group:second"],
    require: [],
    exclude: [],
  });
  await server.db
    .insert(publishedAccess)
    .values({ version: version + 1, actor: owner.id, document: book });
  const now = Date.now();
  const until = new Date(now + 180_000);
  await server.db.insert(membership).values(
    ["unrelated", "first", "second"].map((group, i) => ({
      userId: owner.id,
      group,
      expiresAt: new Date(now + (i + 1) * 60_000),
    })),
  );
  const read = (at: Date) =>
    server.db.transaction((tx) =>
      eligible(
        tx,
        { userId: owner.id, sessionId: login.session.id, clientId: client.id },
        () => at,
      ),
    );
  assert.deepEqual((await read(new Date()))?.sessionExpiresAt, until);
  assert.deepEqual((await read(new Date(now + 121_000)))?.sessionExpiresAt, until);
  assert.equal(await read(until), undefined);
});
