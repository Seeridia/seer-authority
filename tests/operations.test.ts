import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { createLocalJWKSet, type JSONWebKeySet, jwtVerify } from "jose";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { type KeyMode, manageKeys } from "@/server/ops/keys";
import { maintain } from "@/server/ops/maintenance";
import { testDatabase } from "./support/postgres";

const ingress = randomBytes(32).toString("hex");
const settings = {
  origin: "https://identity.test",
  serviceOrigin: "https://service.test",
  serviceIngressKey: ingress,
  secret: randomBytes(32).toString("hex"),
};
let database: Awaited<ReturnType<typeof testDatabase>>;
let server: ReturnType<typeof createAuthority>;
before(async () => {
  database = await testDatabase();
  await migrateDatabase(database.pool);
  server = createAuthority(database.pool, settings);
});
after(async () => database?.close());
const probe = (path: string, target = settings.serviceOrigin, key = ingress) =>
  server.handle(
    new Request(`${target}/internal/health/${path}`, {
      headers: { "x-seer-service-ingress": key },
    }),
  );
test("V22 · prepublish, activate and retire under lock with real Better Auth tokens and a cached JWKS", async () => {
  const run = (mode: KeyMode, kid?: string) => manageKeys(server.db, settings, mode, kid);
  const keys = async () =>
    (await (
      await server.handle(new Request(`${settings.origin}/api/auth/jwks`))
    ).json()) as JSONWebKeySet;
  const issuer = `${settings.origin}/api/auth`;
  const mint = async () =>
    (
      await server.auth.api.signJWT({
        body: { payload: { sub: "lab", aud: "lab-app", exp: Math.floor(Date.now() / 1000) + 300 } },
      })
    ).token;
  const verify = async (token: string, jwks: JSONWebKeySet) =>
    (
      await jwtVerify(token, createLocalJWKSet(jwks), {
        issuer,
        audience: "lab-app",
        algorithms: ["RS256"],
      })
    ).protectedHeader.kid;
  assert.equal((await run("status")).phase, "empty");
  const { active: first } = await run("init");
  assert.ok(first);
  await assert.rejects(run("init"));
  const old = await mint();
  const initial = await keys();
  assert.equal(await verify(old, initial), first);
  await assert.rejects(run("stage", "stale"));
  const outcomes = await Promise.allSettled([run("stage", first), run("stage", first)]);
  assert.equal(outcomes.filter((x) => x.status === "fulfilled").length, 1);
  const published = await run("status");
  assert.equal(published.phase, "published");
  const next = published.next;
  assert.ok(next && next !== first);
  const cached = await keys();
  assert.equal(cached.keys.length, 2);
  assert.ok(cached.keys.every((k) => !k.d && !k.p && !k.q));
  assert.equal(await verify(await mint(), initial), first);
  await assert.rejects(run("activate", next));
  await assert.rejects(run("retire", first));
  await database.pool.query("UPDATE signing_rollover SET published_at=now()-interval '30 days'");
  await assert.rejects(run("activate", next));
  await run("republish", next);
  await assert.rejects(run("activate", next));
  await database.pool.query("UPDATE signing_rollover SET published_at=now()-interval '25 hours'");
  assert.equal((await run("activate", next)).active, next);
  const fresh = await mint();
  assert.equal(await verify(fresh, cached), next);
  assert.equal(await verify(old, await keys()), first);
  await assert.rejects(run("activate", next));
  await assert.rejects(run("retire", first));
  await database.pool.query("UPDATE signing_rollover SET activated_at=now()-interval '25 hours'");
  await assert.rejects(run("retire", next));
  assert.equal((await run("retire", first)).phase, "stable");
  const final = await keys();
  assert.equal(final.keys.length, 1);
  await assert.rejects(verify(old, final));
  assert.equal(await verify(fresh, final), next);
  assert.equal(
    (
      await database.pool.query(
        "SELECT count(*)::int AS n FROM audit_event WHERE action like 'signing.%'",
      )
    ).rows[0].n,
    5,
  );
});
test("V21–23 · probes enforce service origin and ingress, verify real signing and redact metrics", async () => {
  assert.equal((await probe("ready", settings.origin)).status, 404);
  assert.equal((await probe("ready", undefined, "bad")).status, 404);
  assert.equal((await probe("metrics?access=bogus")).status, 404);
  assert.equal((await probe("live")).status, 200);
  assert.equal((await probe("ready")).status, 200);
  const bad = createAuthority(database.pool, {
    ...settings,
    secret: randomBytes(32).toString("hex"),
  });
  const unavailable = await bad.handle(
    new Request(`${settings.serviceOrigin}/internal/health/ready`, {
      headers: { "x-seer-service-ingress": ingress },
    }),
  );
  assert.equal(unavailable.status, 503);
  assert.deepEqual(await unavailable.json(), { status: "unavailable" });
  await server.handle(
    new Request(`${settings.origin}/api/v1/admin/never-reflect`, {
      headers: { authorization: "Bearer never-reflect" },
    }),
  );
  const res = await probe("metrics");
  assert.equal(res.status, 200);
  assert.ok(res.headers.get("cache-control")?.includes("no-store"));
  const details = await res.json();
  assert.equal(details.requests.admin.rejected, 1);
  assert.equal(details.queues.deliveryFailed, 0);
  for (const value of [ingress, settings.secret, "never-reflect", settings.origin])
    assert.ok(!JSON.stringify(details).includes(value));
});
test("V21 · service and browser ports cannot share a hostname", () => {
  for (const serviceOrigin of ["https://identity.test:9443", "https://identity.test.:9443"])
    assert.throws(
      () => createAuthority(database.pool, { ...settings, serviceOrigin }),
      /private origin/,
    );
});
test("V24 · readback counts unmanaged OAuth clients even without a policy", async () => {
  const id = randomUUID();
  await database.pool.query(
    "INSERT INTO oauth_client(id,client_id,redirect_uris) VALUES ($1,$1,ARRAY['https://unmanaged.test/cb'])",
    [id],
  );
  try {
    const report = async () => await (await probe("ready")).json();
    const current = await report();
    assert.equal(current.unregistered, 1);
    assert.ok(!JSON.stringify(current).includes(id));
    await database.pool.query("UPDATE oauth_client SET disabled=true WHERE client_id=$1", [id]);
    assert.equal((await report()).unregistered, 0);
  } finally {
    await database.pool.query("DELETE FROM oauth_client WHERE client_id=$1", [id]);
  }
});
test("V23 · dry run, expiry, interrupted mail and no destructive retry", async () => {
  await database.pool.query(
    `INSERT INTO mail_job(id,payload,status,expires_at) VALUES
   ($1,'expired','queued',now()-interval '1 second'),($2,NULL,'sending',now()-interval '1 hour')`,
    [randomUUID(), randomUUID()],
  );
  await database.pool.query(
    "INSERT INTO identity_attempt(bucket,hits,expires_at) VALUES ('old',1,now()-interval '1 minute'),('live',2,now()+interval '1 day')",
  );
  assert.equal((await maintain(server.db)).counts.attempts, 1);
  const one = await maintain(server.db, true);
  assert.equal(one.counts.attempts, 1);
  assert.equal(one.counts.expiredMail, 1);
  assert.equal(one.counts.interruptedMail, 1);
  assert.equal((await maintain(server.db, true)).counts.attempts, 0);
  const { rows } = await database.pool.query(
    "SELECT status FROM mail_job WHERE payload IS NULL ORDER BY status",
  );
  assert.deepEqual(
    rows.map((x) => x.status),
    ["expired", "unknown"],
  );
  assert.equal((await database.pool.query("SELECT hits FROM identity_attempt")).rows[0].hits, 2);
});
