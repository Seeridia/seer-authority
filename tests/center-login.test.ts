import assert from "node:assert/strict";
import test from "node:test";
import { registerUser } from "./support/fixtures";
import { enroll, memberLab, memberOrigin, password } from "./support/member";

test("V09 · center login needs its own browser-bound challenge and only one tab can use a time step", async (t) => {
  const lab = await memberLab(t);
  const operator = await registerUser(lab.center, "operator", { totp: true });
  const credentials = { identifier: operator.email, password: operator.password };
  const start = async () => {
    const device = lab.client();
    const result = await device.post("sign-in", credentials);
    assert.equal(result.status, 202);
    const { location, challenge } = await result.json();
    assert.equal(challenge, "totp");
    assert.ok(!(await device.session()));
    const url = new URL(location, memberOrigin);
    assert.equal(url.pathname, "/sign-in/factor");
    return { device, ticket: url.searchParams.get("ticket") };
  };
  const a = await start(),
    b = await start();
  const code = operator.totp?.generate();
  assert.equal((await b.device.post("complete-login", { ticket: a.ticket, code })).status, 401);
  const finish = ({ device, ticket }: typeof a) => device.post("complete-login", { ticket, code });
  const results = await Promise.all([finish(a), finish(b)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 401]);
  assert.notEqual(!!(await a.device.session()), !!(await b.device.session()));
  assert.equal((await finish(a)).status, 401);
  assert.equal((await finish(b)).status, 401);
  const revoked = await start();
  await lab.center.disableAccount(operator.id, true);
  await lab.center.disableAccount(operator.id, false);
  assert.equal(
    (
      await revoked.device.post("complete-login", {
        ticket: revoked.ticket,
        code: operator.totp?.generate({ timestamp: Date.now() + 30000 }),
      })
    ).status,
    401,
  );
  assert.ok(!(await revoked.device.session()));
});

test("V08 · replacing a center login revokes its previous device without changing a different browser", async (t) => {
  const lab = await memberLab(t);
  const first = await enroll(lab, "firstlogin");
  const next = await enroll(lab, "newlogin");
  const a = await first.signIn(),
    b = await first.signIn();
  const snapshot = lab.client();
  for (const [k, v] of a.jar) snapshot.jar.set(k, v);
  assert.equal(
    (await a.post("sign-in", { ...next.credentials, password: password() })).status,
    401,
  );
  assert.ok(await snapshot.session());
  assert.equal((await a.post("sign-in", next.credentials)).status, 200);
  assert.ok(!(await snapshot.session()));
  assert.ok((await a.session())?.user.email === next.email);
  assert.ok((await b.session())?.user.email === first.email);
});
