import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { session } from "@/server/db/auth-schema";
import { registerClient, registerUser } from "./support/fixtures";
import { enroll, memberLab, memberOrigin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

async function prepare(t: TestContext) {
  const lab = await memberLab(t);
  const owner = await enroll(lab, "rotation");
  const registrar = await registerUser(lab.center, "registrar");
  const client = await registerClient(lab.center, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, client, inProcess(lab.center.handle));
  const browser = agent(memberOrigin, lab.center.handle);
  const begin = async () => {
    const initial = await browser.visit((await rp.begin("login")).url);
    return () =>
      browser.request("/api/v1/interaction", {
        action: "login",
        flow: initial.searchParams.get("flow"),
        email: owner.username,
        password: owner.phrase,
      });
  };
  return { lab, owner, browser, begin };
}

test("V07 · a reset queued first cannot be followed by a session using the superseded password", async (t) => {
  const { lab, owner, begin, browser } = await prepare(t);
  const start = await begin();
  const helper = lab.client();
  await helper.post("forgot-password", { email: owner.email });
  const token = await lab.deliver();
  const blocker = await lab.pool.connect();
  const holder = (await blocker.query("select pg_backend_pid() as pid")).rows[0].pid;
  // Hold the common account lock, queue reset, then login. Only inspect
  // lock counts, never query text, parameters, hashes or credentials.
  async function queued(count: number) {
    for (let i = 0; i < 400; i++) {
      const response = await lab.pool.query(
        `with recursive queue(pid) as (
          select $1::integer
          union
          select a.pid from pg_stat_activity a join queue q on q.pid=any(pg_blocking_pids(a.pid))
          where a.datname=current_database() and a.wait_event_type='Lock'
        ) select count(*)-1 as waiting from queue`,
        [holder],
      );
      if (Number(response.rows[0]?.waiting) >= count) return;
      await delay(20);
    }
    throw new Error("Expected transactions to queue on the same account");
  }
  try {
    await blocker.query("BEGIN");
    await blocker.query(
      'SELECT 1 FROM access_principal WHERE user_id=(SELECT id FROM "user" WHERE email=$1) FOR UPDATE',
      [owner.email],
    );
    const reset = helper.post("reset-password", { token, password: password() });
    await queued(1);
    const pending = start();
    await queued(2);
    await blocker.query("COMMIT");
    assert.equal((await reset).status, 200);
    assert.equal((await pending).status, 401);
    assert.equal((await browser.request("/api/v1/me/sessions")).status, 403);
  } finally {
    await blocker.query("ROLLBACK");
    blocker.release();
  }
});

test("V08 · an unconfirmed session deletion fails closed on logout and rolls back both kinds of rotation", async (t) => {
  const { lab, browser, owner, begin } = await prepare(t);
  const direct = () => browser.request("/api/v1/identity/sign-in", owner.credentials);
  assert.equal((await direct()).status, 200);
  const rotate = await begin();
  const sessions = () => lab.center.db.select({ id: session.id }).from(session);
  const count = (await sessions()).length;
  await lab.pool.query(`CREATE FUNCTION hold_device() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;
 CREATE TRIGGER fixture_keep BEFORE DELETE ON "session" FOR EACH ROW EXECUTE FUNCTION hold_device();`);
  for (const operation of [rotate, direct, () => browser.request("/api/auth/sign-out", {})]) {
    const response = await operation();
    assert.equal(response.status, 503);
    assert.equal(response.headers.get("set-cookie"), null);
    assert.equal((await sessions()).length, count);
    assert.equal((await browser.request("/api/v1/me/sessions")).status, 200);
  }
  await lab.pool.query('DROP TRIGGER fixture_keep ON "session"');
  assert.equal((await browser.request("/api/auth/sign-out", {})).status, 200);
  assert.equal((await browser.request("/api/v1/me/sessions")).status, 403);
});
