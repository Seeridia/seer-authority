import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { createAuthority } from "../src/server/authority";
import { migrateDatabase } from "../src/server/db/migrate";
import { mailerFromEnv } from "../src/server/identity/mail";
import { enqueue } from "../src/server/identity/outbox";
import { evaluate, observation, type Signals } from "../src/server/ops/alerts";
import {
  deployLabClients,
  type Person,
  registerClient,
  registerUser,
} from "../tests/support/fixtures";
import { type Lab, laboratory } from "../tests/support/https";
import { startMailCapture } from "../tests/support/mail-capture";
import { testDatabase } from "../tests/support/postgres";
import { agent, relyingParty } from "../tests/support/protocol";

let phase = "initialize";
function summary(samples: number[]) {
  const ordered = samples.toSorted((a, b) => a - b);
  function quantile(p: number) {
    return Math.round(ordered[Math.ceil(ordered.length * p) - 1] ?? 0);
  }
  return { n: ordered.length, p50: quantile(0.5), p95: quantile(0.95), p99: quantile(0.99) };
}
const signals = (): Signals => ({
  observedAt: new Date().toISOString(),
  backupAt: new Date().toISOString(),
  negativeAccessDenied: true,
  collectionHealthy: true,
  independentlyRecoverable: true,
  githubAvailable: true,
  smtpAvailable: true,
});
async function exercise(
  lab: Lab,
  db: Awaited<ReturnType<typeof testDatabase>>,
  capture: Awaited<ReturnType<typeof startMailCapture>>,
) {
  const secret = randomBytes(32).toString("hex");
  const { origin, issuer, serviceOrigin } = lab;
  const server = createAuthority(db.pool, {
    origin,
    secret,
    mailer: mailerFromEnv({ ...capture.env, NODE_ENV: "test" }, origin),
  });
  const accounts: Person[] = [];
  for (let i = 0; i < 10; i++) accounts.push(await registerUser(server, `test-${i}`));
  function person(n: number) {
    const user = accounts[n % accounts.length];
    assert.ok(user);
    return user;
  }
  const app = await registerClient(server, person(0), "reader", lab.reader);
  const url = new URL(db.url);
  url.searchParams.set("options", "-c lock_timeout=700ms");
  await lab.start(url.toString(), secret, {
    ...capture.env,
    ...(await deployLabClients(server, { blog: app })),
  });
  const inspect = async () =>
    observation.parse(await (await lab.request(`${serviceOrigin}/internal/health/metrics`)).json());
  const access = (action: string, body: object) =>
    lab.request(
      `${serviceOrigin}/internal/v1/access/${action}`,
      "POST",
      {
        authorization: `Bearer ${app.service}`,
        "content-type": "application/json",
      },
      JSON.stringify(body),
    );
  assert.equal((await lab.request(`${serviceOrigin}/internal/health/ready`)).status, 200);
  const rp = await relyingParty(issuer, app, lab.transport);
  let cursor = 0;
  async function run(threads: number, runs: number) {
    const start = await inspect();
    const rss = [start.process.rssBytes];
    const timer = setInterval(() => {
      void inspect()
        .then((x) => rss.push(x.process.rssBytes))
        .catch(() => {});
    }, 150);
    const started = performance.now();
    const times = {
      login: [] as number[],
      redeem: [] as number[],
      check: [] as number[],
      total: [] as number[],
    };
    let errors = 0;
    const exerciseOne = async (user: Person) => {
      const browser = agent(origin, async (req) =>
        lab.request(
          req.url,
          req.method as "POST" | "GET",
          Object.fromEntries(req.headers),
          req.body ? await req.text() : undefined,
        ),
      );
      const step = await rp.begin();
      const before = performance.now();
      const page = await browser.visit(step.url);
      let callback = await browser.submit(page, {
        action: "login",
        email: user.email,
        password: user.password,
      });
      if (callback.pathname === "/consent")
        callback = await browser.submit(callback, { action: "consent", accept: true });
      const logged = performance.now();
      const { tokens, claims } = await rp.redeem(callback, step.checks);
      assert.ok(claims.sub === user.id && tokens.id_token);
      const redeemed = await access("exchange", { idToken: tokens.id_token });
      assert.equal(redeemed.status, 201);
      const item = await redeemed.json();
      const granted = performance.now();
      const check = async () => {
        const then = performance.now();
        const r = await access("check", { accessId: item.accessId });
        assert.equal(r.status, 200);
        assert.equal((await r.json()).maxAgeSeconds, 60);
        times.check.push(performance.now() - then);
      };
      for (let tick = 0; tick < 4; tick++) await check();
      times.login.push(logged - before);
      times.redeem.push(granted - logged);
      times.total.push(performance.now() - before);
      return { accessId: item.accessId as string, user };
    };
    let sample: Awaited<ReturnType<typeof exerciseOne>> | undefined;
    try {
      for (let round = 0; round < runs; round++) {
        const results = await Promise.allSettled(
          Array.from({ length: threads }, () => exerciseOne(person(cursor++))),
        );
        for (const result of results) {
          if (result.status === "rejected") {
            errors++;
            continue;
          }
          sample = result.value;
        }
      }
    } finally {
      clearInterval(timer);
    }
    const elapsed = performance.now() - started;
    const finish = await inspect();
    rss.push(finish.process.rssBytes);
    const cpu =
      finish.process.cpu.user +
      finish.process.cpu.system -
      start.process.cpu.user -
      start.process.cpu.system;
    const result = {
      threads,
      errors,
      login: summary(times.login),
      redeem: summary(times.redeem),
      check: summary(times.check),
      total: summary(times.total),
      journeysPerSecond: +((times.total.length * 1000) / elapsed).toFixed(2),
      cpuPercent: Math.round(cpu / (elapsed * 10)),
      peakRssMiB: Math.round(Math.max(...rss) / 1048576),
      peakWaiting: finish.process.peakWaiting,
    };
    console.log("LOAD", JSON.stringify(result));
    assert.equal(errors, 0);
    assert.ok(sample);
    return { result, sample };
  }
  phase = "warm-up";
  await run(1, 2);
  phase = "baseline";
  const baseline = await run(1, 10);
  phase = "steady";
  const steady = await run(4, 5);
  phase = "burst";
  const {
    result: burst,
    sample: { accessId, user },
  } = await run(8, 4);
  // Relative lab budget with an absolute ceiling, not a production SLO.
  const checks = Math.min(750, Math.max(250, baseline.result.check.p95 * 12));
  const total = Math.min(4500, Math.max(2000, baseline.result.total.p95 * 10));
  for (const row of [steady.result, burst]) {
    assert.ok(row.total.p95 <= total && row.check.p95 <= checks);
  }
  console.log(
    `PASS V23 synthetic budget p95 total=${total}ms check=${checks}ms and no failed journeys`,
  );
  phase = "slow database";
  const first = await inspect();
  const blocker = await db.pool.connect();
  try {
    await blocker.query("BEGIN");
    await blocker.query("SELECT 1 FROM access_principal WHERE user_id=$1 FOR UPDATE", [user.id]);
    const slow = await access("check", { accessId });
    assert.equal(slow.status, 503);
    const problem = await slow.json();
    assert.equal(problem.code, "unavailable");
    assert.deepEqual(Object.keys(problem).sort(), ["code", "requestId"]);
    assert.ok(typeof problem.requestId === "string" && problem.requestId.length > 0);
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
  }
  const second = await inspect();
  assert.ok(evaluate(second, first, signals()).critical.includes("access_unavailable"));
  assert.equal((await access("check", { accessId })).status, 200);
  assert.deepEqual(evaluate(await inspect(), second, signals()).critical, []);
  console.log("PASS V23 database lock contention, 503, alert, recovery");
  phase = "SMTP timeout";
  capture.failNext("silent");
  await server.db.transaction((tx) =>
    enqueue(tx, secret, { kind: "password-changed", to: "lab@example.test" }),
  );
  const mail = server.deliverMail();
  assert.equal((await access("check", { accessId })).status, 200);
  assert.deepEqual(await mail, { sent: 0, unknown: 1 });
  assert.deepEqual(await server.deliverMail(), { sent: 0, unknown: 0 });
  assert.equal(capture.connections, 1);
  assert.ok(evaluate(await inspect(), second, signals()).warnings.includes("mail_delivery"));
  await server.db.transaction((tx) =>
    enqueue(tx, secret, { kind: "password-changed", to: "recovery@example.test" }),
  );
  assert.deepEqual(await server.deliverMail(), { sent: 1, unknown: 0 });
  console.log(
    "PASS V23 local SMTP timeout does not block access checks, unknown delivery not resent, fresh delivery succeeds",
  );
  phase = "revocation backlog";
  await server.withdraw(user.id, app.id);
  const then = performance.now();
  assert.equal((await access("check", { accessId })).status, 403);
  const denial = Math.ceil(performance.now() - then);
  await db.pool.query(
    "UPDATE revocation_outbox SET created_at=now()-interval '90 seconds' WHERE state='ready'",
  );
  assert.ok(evaluate(await inspect(), second, signals()).critical.includes("revocation_lag"));
  let delivered = 0;
  for (;;) {
    const r = await access("notices", { action: "claim" });
    assert.equal(r.status, 200);
    const { items } = await r.json();
    if (!items.length) break;
    for (const { id, lease } of items) {
      assert.equal((await access("notices", { action: "ack", id, lease })).status, 204);
      delivered++;
    }
  }
  assert.ok(delivered > 0);
  const after = await inspect();
  assert.equal(after.queues.deliveryPending, 0);
  assert.deepEqual(evaluate(after, second, signals()).critical, []);
  assert.equal((await access("check", { accessId })).status, 403);
  const critical = evaluate(after, second, {
    ...signals(),
    backupAt: new Date(Date.now() - 90000000).toISOString(),
    collectionHealthy: false,
    negativeAccessDenied: false,
    independentlyRecoverable: false,
  });
  assert.equal(critical.critical.length, 4);
  console.log(
    `PASS V23 deny after withdrawal=${denial}ms, backlog=${delivered}, alert, drain, stale backup, public collection and access alarms`,
  );
}
async function main() {
  const db = await testDatabase();
  try {
    await migrateDatabase(db.pool);
    const lab = await laboratory();
    try {
      const capture = await startMailCapture();
      try {
        await exercise(lab, db, capture);
      } finally {
        await capture.close();
      }
    } finally {
      await lab.close();
    }
  } finally {
    await db.close();
  }
}
main().catch((error) => {
  console.error("FAIL V23", phase, error.name, error.stack?.match(/load.ts:\d+/)?.[0]);
  process.exitCode = 1;
});
