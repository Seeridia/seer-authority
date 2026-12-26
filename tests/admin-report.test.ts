import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { auditEvent, authorityAdmin, principal } from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { registerUser, sessionCookie } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

const day = 86400_000;
const iso = (time: number) => new Date(time).toISOString();

test("A1/A2/A7 · login reports and audit drill-down share the same events", async (t) => {
  const database = await testDatabase();
  t.after(() => database.close());
  await migrateDatabase(database.pool);
  // The report crosses both Shanghai midnight and the calendar year.
  const today = Date.parse("2026-01-01T00:00:00+08:00");
  const now = today + 15 * 60_000;
  t.mock.timers.enable({ apis: ["Date"], now });
  const origin = "https://issuer.test";
  const privateIngressKey = randomBytes(32).toString("hex");
  const server = createAuthority(database.pool, {
    origin,
    privateIngressKey,
    secret: randomBytes(32).toString("hex"),
  });
  const admin = await registerUser(server, "reportadmin", { totp: true });
  const member = await registerUser(server, "reportmember", { group: "report-managers" });
  const waiting = await registerUser(server, "reportwaiting");
  await server.db.insert(authorityAdmin).values([{ userId: admin.id }, { userId: waiting.id }]);
  await server.db.update(principal).set({ disabled: true }).where(eq(principal.userId, member.id));
  const headers = await privateHeaders(server.auth, admin.id);
  headers.set("origin", origin);
  headers.set("x-seer-private-ingress", privateIngressKey);
  headers.set("content-type", "application/json");
  const request = (path: string, body?: object) =>
    server.handle(
      new Request(`${origin}/api/v1/admin/${path}`, {
        method: body ? "POST" : "GET",
        headers,
        body: body && JSON.stringify(body),
      }),
    );
  const opened = await request("session", { code: admin.totp?.generate() });
  assert.equal(opened.status, 200);
  headers.set("cookie", `${headers.get("cookie")}; ${sessionCookie(opened.headers)}`);
  async function read(path: string, body?: object) {
    const response = await request(path, body);
    assert.equal(response.status, 200, path);
    return response.json();
  }

  const since = now - day;
  const first = today - 6 * day;
  const center = { action: "login", resource: "password" };
  const direct = { action: "admin.session", resource: "console" };
  const success = { decision: "allowed", reason: "verified", actor: admin.id } as const;
  const denial = { decision: "denied", reason: "invalid_credentials", target: admin.id } as const;
  await server.db.insert(auditEvent).values(
    [
      { id: "old", at: first - 1, ...direct, ...success },
      { id: "first", at: first, ...center, ...success, actor: member.id, target: member.id },
      { id: "outside", at: since - 1, ...direct, ...denial },
      { id: "boundary", at: since, ...center, ...denial },
      { id: "yesterday", at: today - 1, ...direct, ...success },
      { id: "today", at: today, ...direct, ...denial },
      { id: "step", at: today, action: "admin.session", ...denial, actor: admin.id },
      { id: "other", at: today, action: "user.update", resource: "console", ...denial },
      {
        id: "delivery",
        at: today,
        action: "client.delivery",
        decision: "failed" as const,
        reason: "delivery_abandoned",
      },
      {
        id: "waiting",
        at: today,
        action: "client.delivery",
        decision: "pending" as const,
        reason: "pending",
      },
    ].map(({ at, ...event }) => ({ ...event, at: new Date(at), requestId: event.id })),
  );

  const overview = await read("overview");
  await t.test("24h failures include denied console logins and exclude step-ups", async () => {
    assert.equal(overview.updatedAt, iso(now));
    assert.equal(overview.since, iso(since));
    assert.equal(overview.failures, 2);
    const query = new URLSearchParams({
      action: "login",
      decision: "denied",
      since: overview.since,
    });
    const failures = await read(`audit?${query}`);
    assert.equal(failures.total, overview.failures);
    assert.deepEqual(
      failures.items.map((row: { id: string }) => row.id),
      ["today", "boundary"],
    );
    assert.equal(failures.items[0].action, "admin.session");
    assert.equal(failures.items[0].resource, "console");
  });

  await t.test("each Shanghai calendar day uses inclusive start and exclusive end", async () => {
    assert.deepEqual(overview.daily, [
      { day: "2025-12-26", allowed: 1, denied: 0 },
      { day: "2025-12-27", allowed: 0, denied: 0 },
      { day: "2025-12-28", allowed: 0, denied: 0 },
      { day: "2025-12-29", allowed: 0, denied: 0 },
      { day: "2025-12-30", allowed: 0, denied: 0 },
      { day: "2025-12-31", allowed: 1, denied: 2 },
      { day: "2026-01-01", allowed: 0, denied: 1 },
    ]);
    for (const row of overview.daily) {
      const start = Date.parse(`${row.day}T00:00:00+08:00`);
      const query = new URLSearchParams({
        action: "login",
        since: iso(start),
        until: iso(start + day),
      });
      const events = await read(`audit?${query}`);
      assert.equal(events.total, row.allowed + row.denied);
      for (const decision of ["allowed", "denied"]) {
        assert.equal(
          events.items.filter((item: { decision: string }) => item.decision === decision).length,
          row[decision],
        );
      }
    }
    assert.equal(
      (await request("audit/search", { action: "login", since: iso(today), until: iso(today) }))
        .status,
      400,
    );
  });

  await t.test(
    "search keeps actor, target, decision, pagination and exact action filters",
    async () => {
      const filter = {
        action: "login",
        q: admin.name,
        target: admin.id,
        decision: "denied",
        limit: 1,
      };
      const page = await read("audit/search", filter);
      assert.equal(page.total, 3);
      assert.equal(page.items[0].id, "today");
      const next = await read("audit/search", { ...filter, cursor: page.nextCursor });
      assert.equal(next.total, 3);
      assert.equal(next.items[0].id, "boundary");
      const last = await read("audit/search", { ...filter, cursor: next.nextCursor });
      assert.equal(last.items[0].id, "outside");
      assert.equal(last.nextCursor, null);
      assert.equal((await read("audit/search", { ...filter, q: member.name })).total, 0);
      assert.equal((await read(`audit?action=login&actor=${admin.id}`)).total, 2);
      assert.equal((await read("audit/search", { ...filter, actor: admin.id })).total, 0);
      assert.equal((await read("audit?action=admin.session&decision=allowed")).total, 3);
      assert.equal((await read("audit?action=admin.session&decision=denied")).total, 3);
      for (const decision of ["pending", "failed"]) {
        assert.equal((await read(`audit?action=login&decision=${decision}`)).total, 0);
        assert.equal((await read(`audit?decision=${decision}`)).total, 1);
      }
    },
  );

  await t.test("active session drill-down lists users and counts unexpired sessions", async () => {
    const active = await read("users?sessions=active");
    assert.ok(active.total > 0);
    assert.ok(active.items.every((item: { activeSessions: number }) => item.activeSessions > 0));
    assert.equal(
      active.items.reduce(
        (total: number, item: { activeSessions: number }) => total + item.activeSessions,
        0,
      ),
      overview.active,
    );
    const idle = await read("users/search", { sessions: "none" });
    assert.equal(active.total + idle.total, overview.users);
    assert.ok(idle.items.every((item: { activeSessions: number }) => item.activeSessions === 0));
    assert.equal((await request("users?sessions=unknown")).status, 400);
  });

  await t.test("directory activity only advances on successful authentication", async () => {
    assert.equal(overview.users, 3);
    assert.equal((await read("users")).total, overview.users);
    const missing = await read("users?role=authority_admin&mfa=disabled");
    assert.equal(overview.missingMfa, 1);
    assert.equal(missing.total, overview.missingMfa);
    assert.equal(missing.items[0].id, waiting.id);
    assert.equal(missing.items[0].lastLoginAt, null);
    const last = iso(today - 1);
    assert.equal((await read(`users/${admin.id}`)).lastLoginAt, last);
    const filter = { since: last, status: "active", role: "authority_admin", mfa: "enabled" };
    const admins = await read("users/search", filter);
    assert.equal(admins.total, 1);
    assert.equal(admins.items[0].id, admin.id);
    assert.equal(admins.items[0].lastLoginAt, last);
    assert.equal((await read("users/search", { since: iso(today) })).total, 0);
    const members = await read("users/search", {
      group: "report-managers",
      role: "member",
      status: "disabled",
      mfa: "disabled",
    });
    assert.equal(members.total, 1);
    assert.equal(members.items[0].id, member.id);
    assert.equal(members.items[0].lastLoginAt, iso(first));
  });
});
