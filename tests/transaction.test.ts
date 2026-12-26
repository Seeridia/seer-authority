import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import { accessEndpoint } from "@/server/access/admission";
import { session } from "@/server/db/auth-schema";
import { pending } from "@/server/db/schema";
import { providerWrite } from "@/server/provider/write";
import { database, internal, issuer, readerCode, server } from "./support/authority";

// Use two real connections, and advance the application clock only once Postgres
// confirms that the request is waiting on the locked authorization row.
for (const deadline of ["transaction", "identity", "session", "service"] as const) {
  test(`V05 · exchange rechecks the ${deadline} deadline after waiting for the grant`, async () => {
    const { user, client, exchange } = await readerCode(`wait-${deadline}`);
    const tokens = await exchange();
    assert.equal(tokens.status, 200);
    const { id_token: idToken } = await tokens.json();
    let ms = Date.now();
    const access = accessEndpoint(
      server.db,
      issuer,
      () => server.auth.api.getJwks(),
      () => new Date(ms),
    );
    const at = new Date(ms + 10_000);
    if (deadline === "transaction")
      await database.pool.query("UPDATE auth_transaction SET expires_at=$1 WHERE client_id=$2", [
        at,
        client.id,
      ]);
    if (deadline === "session") {
      // The generated identity schema stores these timestamps in UTC without
      // an offset. Write through the provider's Drizzle mapping on any host.
      const [row] = await server.db
        .update(session)
        .set({ expiresAt: at })
        .where(eq(session.userId, user.id))
        .returning({ end: session.expiresAt });
      assert.equal(row?.end.getTime(), at.getTime());
    }
    if (deadline === "service")
      await database.pool.query("UPDATE service_binding SET expires_at=$1 WHERE client_id=$2", [
        at,
        client.id,
      ]);

    const holder = await database.pool.connect();
    let request: Promise<Response> | undefined;
    try {
      await holder.query("BEGIN");
      await holder.query("SELECT 1 FROM auth_transaction WHERE client_id=$1 FOR UPDATE", [
        client.id,
      ]);
      request = access(
        new Request(`${internal}/internal/v1/access/exchange`, {
          method: "POST",
          headers: {
            "content-type": "application/json",
            authorization: `Bearer ${client.service}`,
          },
          body: JSON.stringify({ idToken }),
        }),
      );
      let waiting = false;
      for (let attempt = 0; attempt < 300 && !waiting; attempt++) {
        const locks = await holder.query(
          "SELECT 1 FROM pg_locks WHERE NOT granted AND pg_backend_pid()=ANY(pg_blocking_pids(pid))",
        );
        waiting = Boolean(locks.rowCount);
        if (!waiting) await delay(5);
      }
      assert.ok(waiting);
      ms += deadline === "identity" ? 301_000 : 10_000;
    } finally {
      await holder.query("ROLLBACK");
      holder.release();
    }
    assert.equal((await request).status, deadline === "service" ? 401 : 403);
    const created = await database.pool.query(
      "SELECT 1 FROM admission JOIN auth_transaction ON auth_transaction.id=admission.transaction_id WHERE client_id=$1",
      [client.id],
    );
    assert.equal(created.rowCount, 0);
  });
}

test("V05 · a failed provider write discards partial tokens and leaves the code spent", async (t) => {
  const { client, exchange } = await readerCode("failure-signing");
  const logged = t.mock.method(console, "error", () => {});
  await database.pool.query(`
    CREATE FUNCTION fail_issue() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN RAISE EXCEPTION 'synthetic provider failure'; END; $$;
    CREATE TRIGGER fail_issue AFTER INSERT ON oauth_access_token FOR EACH ROW EXECUTE FUNCTION fail_issue();
  `);
  try {
    const response = await exchange();
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { error: "temporarily_unavailable" });
    assert.equal(logged.mock.callCount(), 0);
  } finally {
    logged.mock.restore();
    await database.pool.query(
      "DROP TRIGGER fail_issue ON oauth_access_token; DROP FUNCTION fail_issue()",
    );
  }
  const flow = await database.pool.query("SELECT state FROM auth_transaction WHERE client_id=$1", [
    client.id,
  ]);
  assert.equal(flow.rows[0]?.state, "revoked");
  assert.equal((await exchange()).status, 400);
  const tokens = await database.pool.query("SELECT 1 FROM oauth_access_token WHERE client_id=$1", [
    client.id,
  ]);
  assert.equal(tokens.rowCount, 0);
});

test("V05 · error responses never commit a partial grant even without a thrown exception", async () => {
  const { client } = await readerCode("failure-response");
  const query = eq(pending.clientId, client.id);
  for (const duringIssue of [false, true]) {
    const response = await providerWrite(server.db, async ({ tx, beginIssuance }) => {
      const [row] = await tx.select().from(pending).where(query).for("update");
      assert.ok(row);
      if (duringIssue) await beginIssuance(row.id);
      await tx.update(pending).set({ state: "redeemed" }).where(query);
      return new Response(null, { status: duringIssue ? 400 : 500 });
    });
    assert.equal(response.status, 503);
    const [row] = await server.db.select().from(pending).where(query);
    assert.equal(row?.state, duringIssue ? "revoked" : "code_issued");
  }
});
