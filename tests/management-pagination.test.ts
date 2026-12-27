import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq, sql } from "drizzle-orm";
import { published } from "@/server/access/rules";
import { createAuthority } from "@/server/authority";
import { session } from "@/server/db/auth-schema";
import { personalToken } from "@/server/db/management-schema";
import { migrateDatabase } from "@/server/db/migrate";
import {
  admission,
  authorityAdmin,
  clientPolicy,
  directoryGroup,
  membership,
  pending,
  publishedAccess,
} from "@/server/db/schema";
import { keyed } from "@/server/identity/common";
import { deviceRef } from "@/server/identity/devices";
import { issue } from "@/server/management/credentials";
import { registerClient, registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

test("management cursors survive changes to the live set", async (t) => {
  const database = await testDatabase();
  t.after(() => database.close());
  await migrateDatabase(database.pool);
  const origin = "https://issuer.test";
  const privateIngressKey = randomBytes(32).toString("hex");
  const secret = randomBytes(32).toString("hex");
  const server = createAuthority(database.pool, { origin, secret, privateIngressKey });
  const { db } = server;
  const owner = await registerUser(server, "pager", { totp: true });
  const member = await registerUser(server, "paginated");
  const app = await registerClient(server, member, "reader", "https://reader.test");
  const other = await registerClient(server, member, "reader", "https://other.test");
  const revision = randomUUID();
  await db.insert(authorityAdmin).values({ userId: owner.id, revision });
  const token = issue(secret);
  const expiresAt = new Date(Date.now() + 600_000);
  await db.insert(personalToken).values({
    id: randomUUID(),
    userId: owner.id,
    name: "Pagination",
    digest: token.digest,
    suffix: token.suffix,
    roleRevision: revision,
    securityVersion: 1,
    mode: "confirm",
    scopes: ["sessions:read"],
    networks: [],
    expiresAt,
  });
  const apps = `apps/${app.id}/sessions`;
  const devices = `users/${member.id}/sessions`;
  async function get(path: string, status = 200) {
    const url = new URL(`/api/management/v1/${path}`, origin);
    const response = await server.handle(
      new Request(url, {
        headers: {
          authorization: `Bearer ${token.secret}`,
          "x-seer-private-ingress": privateIngressKey,
        },
      }),
    );
    const body = await response.json();
    assert.equal(response.status, status, `${path} ${body.code}`);
    if (status === 400) assert.equal(body.code, "invalid_query");
    return body;
  }

  function page(path: string, cursor?: string, { status = 200, limit = 1 } = {}) {
    const query = new URLSearchParams({ limit: String(limit) });
    if (cursor) query.set("cursor", cursor);
    return get(`${path}?${query}`, status);
  }

  async function checkCursor(path: string, wrong: string, cursor: string, id: string, raw: string) {
    assert.match(cursor, /^[\w-]{1,128}$/);
    assert.notEqual(cursor, id);
    assert.ok(!Buffer.from(cursor, "base64url").includes(raw));
    const tampered = (cursor.startsWith("a") ? "b" : "a") + cursor.slice(1);
    for (const invalid of [raw, id, tampered]) await page(path, invalid, { status: 400 });
    await page(wrong, cursor, { status: 400 });
    await page(path === apps ? devices : apps, cursor, { status: 400 });
  }

  await t.test("resume after an admission is released or expires", async () => {
    const ids: [string, string, string] = [randomUUID(), randomUUID(), randomUUID()];
    ids.sort();
    const handles = ids.map((id) => keyed(secret, `app-session.${id}`));
    const sessionId = randomUUID();
    for (const id of ids) {
      await db.insert(pending).values({
        id,
        clientId: app.id,
        userId: member.id,
        sessionId,
        securityVersion: 1,
        policyVersion: 1,
        grantVersion: 1,
        requestHash: id,
        nonceHash: id,
        state: "admitted",
        expiresAt,
      });
      await db.insert(admission).values({ id, transactionId: id, expiresAt });
    }
    const first = await page(apps);
    const pair = await page(apps, undefined, { limit: 2 });
    assert.equal(pair.items.length, 2);
    assert.equal(pair.items[1].id, handles[1]);
    assert.equal(first.items[0].id, handles[0]);
    assert.ok(![...ids, sessionId].some((id) => JSON.stringify(first).includes(id)));
    await db.update(admission).set({ releasedAt: new Date() }).where(eq(admission.id, ids[0]));
    const second = await page(apps, first.nextCursor);
    assert.equal(second.items[0].id, handles[1]);
    await db
      .update(admission)
      .set({ expiresAt: new Date(0) })
      .where(eq(admission.id, ids[1]));
    const last = await page(apps, second.nextCursor);
    assert.equal(last.items[0].id, handles[2]);
    assert.equal(last.nextCursor, null);
    assert.deepEqual(await page(apps, pair.nextCursor), last);
    await checkCursor(
      apps,
      `apps/${other.id}/sessions`,
      first.nextCursor,
      first.items[0].id,
      ids[0],
    );
  });

  await t.test("devices retain timestamp precision and a total order after logout", async () => {
    await db
      .update(session)
      .set({ expiresAt: new Date(0) })
      .where(eq(session.userId, member.id));
    await page("users/unknown/sessions", undefined, { status: 404 });
    const empty = await page(devices);
    assert.deepEqual(empty, { version: 1, total: 0, items: [], nextCursor: null });
    // The oldest device has the largest ID. Time must take priority over the tie-breaker.
    const ids = [`b${randomUUID()}`, `a${randomUUID()}`, `c${randomUUID()}`] as const;
    const handles = ids.map((id) => deviceRef(secret, id));
    for (const [index, id] of ids.entries()) {
      await db.insert(session).values({
        id,
        userId: member.id,
        token: randomUUID(),
        createdAt:
          index === 2
            ? sql`timestamp '2026-01-01 10:00:00.000001'`
            : sql`timestamp '2026-01-01 10:00:00.000002'`,
        expiresAt,
      });
    }
    const first = await page(devices);
    const pair = await page(devices, undefined, { limit: 2 });
    assert.equal(pair.items.length, 2);
    assert.equal(pair.items[1].id, handles[1]);
    assert.equal(first.items[0].id, handles[0]);
    assert.equal(first.total, 3);
    assert.equal(first.items[0].current, false);
    assert.ok(!ids.some((id) => JSON.stringify(first).includes(id)));
    await db.delete(session).where(eq(session.id, ids[0]));
    const second = await page(devices, first.nextCursor);
    assert.equal(second.items[0].id, handles[1]);
    assert.equal(second.total, 2);
    assert.equal(second.version, first.version);
    await db
      .update(session)
      .set({ expiresAt: new Date(0) })
      .where(eq(session.id, ids[1]));
    const last = await page(devices, second.nextCursor);
    assert.equal(last.items[0].id, handles[2]);
    assert.equal(last.total, 1);
    assert.equal(last.nextCursor, null);
    assert.deepEqual(await page(devices, pair.nextCursor), last);
    await db.delete(session).where(eq(session.id, ids[2]));
    assert.deepEqual(await page(devices, pair.nextCursor), empty);
    await checkCursor(
      devices,
      `users/${owner.id}/sessions`,
      first.nextCursor,
      first.items[0].id,
      ids[0],
    );
  });

  await t.test("group searches continue by key after the boundary group is renamed", async () => {
    await get("groups", 403);
    await get("groups/pager-a", 403);
    await db
      .update(personalToken)
      .set({ scopes: ["groups:read"] })
      .where(eq(personalToken.digest, token.digest));
    await db.insert(directoryGroup).values([
      { key: "pager-c", name: "Third NEEDLE" },
      { key: "pager-b", name: "Second Needle" },
      { key: "pager-a", name: "First Needle" },
      { key: "pager-needle", name: "Only the key matches" },
      { key: "pager-other", name: "Literal %_\\ marker" },
    ]);
    await db.insert(membership).values([
      { group: "pager-c", userId: member.id },
      { group: "pager-c", userId: owner.id },
    ]);
    await db
      .update(clientPolicy)
      .set({ purpose: "admin", requiredGroup: "pager-c" })
      .where(eq(clientPolicy.clientId, app.id));
    const { book, version } = await published(db);
    const binding = book.apps.find((entry) => entry.clientId === other.id);
    assert.ok(binding);
    binding.order = ["pager-rule"];
    book.sets.push({ id: "pager-set", name: "Readers", members: ["group:pager-needle"] });
    book.rules.push({
      id: "pager-rule",
      name: "Policy group",
      effect: "allow",
      include: ["set:pager-set"],
      require: [],
      exclude: [],
    });
    await db
      .insert(publishedAccess)
      .values({ version: version + 1, actor: "fixture", document: book });

    const first = await get("groups?q=needle&limit=2");
    assert.equal(first.total, 4);
    assert.deepEqual(
      first.items.map((row: { key: string }) => row.key),
      ["pager-a", "pager-b"],
    );
    assert.equal(first.nextCursor, "pager-b");
    await db
      .update(directoryGroup)
      .set({ name: "Renamed", version: 2 })
      .where(eq(directoryGroup.key, first.nextCursor));
    const next = await get(`groups?q=needle&limit=2&cursor=${first.nextCursor}`);
    assert.equal(next.total, 3);
    assert.equal(next.nextCursor, null);
    const direct = await get("groups/pager-c");
    const policy = await get("groups/pager-needle");
    assert.deepEqual(next.items, [direct, policy]);
    assert.deepEqual(direct, {
      key: "pager-c",
      name: "Third NEEDLE",
      version: 1,
      members: 2,
      clients: [{ id: app.id, name: app.name, enabled: true }],
    });
    assert.equal(policy.members, 0);
    assert.deepEqual(policy.clients, [{ id: other.id, name: other.name, enabled: true }]);
    assert.deepEqual(await get("groups?q=needle&cursor=pager-needle"), {
      items: [],
      total: 3,
      nextCursor: null,
    });
    assert.equal((await get("groups/pager-b")).version, 2);
    assert.equal((await get("groups?q=PAGER-")).total, 5);
    assert.deepEqual(await get("groups?q=no-such-pager-group"), {
      items: [],
      total: 0,
      nextCursor: null,
    });
    const afterGap = await get("groups?cursor=pager-bb&limit=1");
    assert.deepEqual(afterGap.items, [direct]);
    assert.equal(afterGap.nextCursor, "pager-c");
    for (const q of ["%", "_", "\\"]) {
      const literal = await get(`groups?q=${encodeURIComponent(q)}`);
      assert.equal(literal.total, 1);
      assert.equal(literal.items[0].key, "pager-other");
    }
    await get("groups/pager-missing", 404);
    await get("groups/pager-c?q=needle", 400);
    await get("groups?cursor=bad.cursor", 400);
    await get("groups?q=one&q=two", 400);
    await get("groups/pager-c/members", 403);
  });
});
