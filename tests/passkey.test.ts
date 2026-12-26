import assert from "node:assert/strict";
import test from "node:test";
import { enroll, memberLab, memberOrigin, password } from "./support/member";

test("V08 · Passkey needs the canonical origin, resident credentials and UV, explicit cancellation spends the ceremony", async (t) => {
  const lab = await memberLab(t);
  const { post, session } = lab.client();
  const action = "passkey/login-options";
  assert.equal((await post(action, {}, { origin: "https://other.test" })).status, 403);
  assert.equal((await post(action, { flow: "x".repeat(24) })).status, 403);
  const start = await post(action);
  assert.equal(start.status, 200);
  const { options, id } = await start.json();
  assert.equal(options.rpId, new URL(memberOrigin).hostname);
  assert.equal(options.userVerification, "required");
  assert.equal((await post("passkey/cancel", { id })).status, 200);
  assert.equal((await post("passkey/cancel", { id })).status, 400);
  assert.ok(!(await session()));
  assert.equal(
    (
      await lab.center.handle(
        new Request(`${memberOrigin}/api/auth/passkey/generate-authenticate-options`),
      )
    ).status,
    404,
  );
});

test("V08 · Passkey registration checks credentials and the same device and does not expose a provider session", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab);
  const a = await owner.signIn(),
    b = await owner.signIn();
  const action = "passkey/register-options";
  assert.equal((await a.post(action, { password: password() })).status, 403);
  const request = await a.post(action, { password: owner.phrase });
  assert.equal(request.status, 200);
  const { options, id } = await request.json();
  assert.equal(options.rp.id, "member.test");
  assert.equal(options.authenticatorSelection.residentKey, "required");
  assert.equal(options.authenticatorSelection.userVerification, "required");
  assert.ok(!options.session);
  for (const [k, v] of a.jar) if (k.startsWith("__Host-seer.key.")) b.jar.set(k, v);
  const finish = { id, response: { id: "unknown", type: "public-key", response: {} } };
  assert.equal((await b.post("passkey/register", finish)).status, 403);
  const reused = await a.post("passkey/register", finish);
  assert.equal(reused.status, 400);
  assert.equal(
    (await a.post("passkey/remove", { id: `key_${"x".repeat(43)}`, password: owner.phrase }))
      .status,
    403,
  );
});

test("V08 · password reauthentication permits enrollment from a two-day-old device without creating an extra session", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab, "returning");
  const device = await owner.signIn();
  const old = (await device.session())?.session.id;
  await lab.pool.query(`UPDATE "session" SET created_at=now()-interval '2 days' WHERE id=$1`, [
    old,
  ]);
  const result = await device.post("passkey/register-options", { password: owner.phrase });
  assert.equal(result.status, 200);
  assert.ok((await device.session())?.session.id === old);
  const count = await lab.pool.query('SELECT count(*) AS total from "session"');
  assert.equal(Number(count.rows[0].total), 1);
});
