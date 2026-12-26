import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { baseline, policyMinutes } from "@/lib/policy";
import { capSessions } from "@/server/admin/access";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { admission, outbox, pending } from "@/server/db/schema";
import { registerClient, registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

test("MFA caps verified reader sessions from exchange, immediately closing and notifying only expired grants", async (t) => {
  const d = await testDatabase();
  t.after(() => d.close());
  await migrateDatabase(d.pool);
  const server = createAuthority(d.pool, {
    origin: "https://id.test",
    serviceOrigin: "https://service.test",
    secret: randomBytes(32).toString("hex"),
  });
  const user = await registerUser(server, "limits");
  const client = await registerClient(server, user, "reader", "https://blog.test");
  const app = {
    id: client.id,
    name: "Blog",
    enabled: true,
    group: null,
    redirects: [],
    private: false,
    managed: false,
  };
  const base = baseline(app);
  const minutes = policyMinutes(app, { ...base, mfa: true });
  assert.equal(policyMinutes(app, base), 10080);
  assert.equal(minutes, 30);
  assert.equal(policyMinutes(app, { ...base, privateNetwork: true }), 30);
  assert.equal(policyMinutes(app, { ...base, mfa: true, minutes: 7 }), 7);
  const at = (m: number) => new Date(Date.now() + m * 60000);
  const startedAt = at(-28);
  for (const id of ["old", "fresh", "short"]) {
    await server.db.insert(pending).values({
      id,
      clientId: client.id,
      userId: user.id,
      sessionId: id,
      securityVersion: 1,
      policyVersion: 1,
      grantVersion: 1,
      requestHash: id,
      nonceHash: id,
      state: "admitted",
      verifiedAt: at(-32),
      createdAt: at(-32),
      expiresAt: at(10),
    });
    await server.db.insert(admission).values({
      id,
      transactionId: id,
      startedAt: id === "old" ? at(-31) : startedAt,
      expiresAt: id === "short" ? at(1) : at(500),
    });
  }
  const run = (limit: number) => server.db.transaction((tx) => capSessions(tx, client.id, limit));
  await run(minutes);
  await run(minutes);
  await run(10080);
  const rows = await server.db.select().from(admission);
  assert.ok(rows.find((a) => a.id === "old")?.releasedAt);
  const active = rows.find((a) => a.id === "fresh");
  assert.ok(active && !active.releasedAt);
  assert.equal(active.expiresAt.getTime(), startedAt.getTime() + 30 * 60000);
  const short = rows.find((a) => a.id === "short");
  assert.ok(short && short.expiresAt < active.expiresAt);
  assert.deepEqual(
    (await server.db.select().from(outbox)).map((n) => n.accessId),
    ["old"],
  );
});
