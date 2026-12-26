import assert from "node:assert/strict";
import test, { type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import { browserStep, mailJob } from "@/server/db/schema";
import { registerClient, registerUser } from "./support/fixtures";
import { memberLab, memberOrigin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

const identity = "/api/v1/identity/";

async function setup(t: TestContext) {
  const lab = await memberLab(t);
  const { center } = lab;
  const owner = await registerUser(center, "registered");
  const app = await registerClient(center, owner, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, app, inProcess(center.handle));
  const client = agent(memberOrigin, center.handle);
  const post = (action: string, body: object) => client.request(identity + action, body);
  const request = await rp.begin("login");
  const login = await client.visit(request.url);
  const flow = login.searchParams.get("flow");
  assert.ok(flow);
  return { lab, owner, app, client, post, login, flow, rp, checks: request.checks };
}

for (const action of ["sign-up", "forgot-password"] as const) {
  const signup = action === "sign-up";
  const redeem = signup ? "verify-email" : "reset-password";
  const username = "new_reader";
  const expected = signup ? { kind: "verify", username } : { kind: "reset" };
  test(`Email login · ${action} resumes only the original browser's application, preserving its nonce and PKCE`, async (t) => {
    const { lab, owner, app, client, post, login, flow, rp, checks } = await setup(t);
    const email = signup ? "new@example.test" : owner.email;
    const request = signup ? { email, username, flow } : { email, flow };
    const other = lab.client();
    if (!signup)
      assert.equal(
        (await other.post("sign-in", { identifier: owner.email, password: owner.password })).status,
        200,
      );
    const foreign = await other.post(action, request);
    assert.equal(foreign.status, 403);
    assert.deepEqual(await foreign.json(), { code: "expired_flow" });
    assert.equal((await lab.center.db.select().from(mailJob)).length, 0);
    const accepted = await post(action, request);
    assert.equal(accepted.status, 202);
    assert.deepEqual(await accepted.json(), { ok: true });
    const token = await lab.deliver();
    assert.ok(!JSON.stringify(lab.inbox).includes(flow));
    assert.deepEqual(await (await other.post("inspect-email", { token })).json(), expected);
    const view = await (await post("inspect-email", { token })).json();
    assert.deepEqual(view, { ...expected, flow, appName: app.name });
    const next = password();
    assert.equal((await post(redeem, { token, password: next, flow })).status, 400);
    assert.equal((await post(redeem, { token, password: next })).status, signup ? 201 : 200);
    assert.equal((await post("inspect-email", { token })).status, 400);
    assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
    if (!signup) assert.ok(!(await other.session()));
    const consent = await client.submit(login, { action: "login", email, password: next });
    assert.equal(consent.pathname, "/consent");
    assert.equal(consent.searchParams.get("flow"), flow);
    const redirect = await client.submit(consent, { action: "consent", accept: true });
    assert.equal(redirect.searchParams.get("state"), checks.expectedState);
    const { claims, profile } = await rp.redeem(redirect, checks);
    assert.equal(claims.nonce, checks.expectedNonce);
    assert.equal(profile.email, email);
  });

  test(`Email login · expired ${action} flow is omitted without invalidating the mailbox proof`, async (t) => {
    const { lab, owner, post, flow } = await setup(t);
    const email = signup ? "other@example.test" : owner.email;
    const body = signup ? { email, username } : { email };
    assert.equal((await post(action, { ...body, flow: "bad" })).status, 400);
    assert.equal((await post(action, { ...body, flow })).status, 202);
    const token = await lab.deliver();
    await lab.center.db
      .update(browserStep)
      .set({ expiresAt: new Date(0) })
      .where(eq(browserStep.id, flow));
    const expired = await post(action, { ...body, flow });
    assert.equal(expired.status, 403);
    assert.deepEqual(await expired.json(), { code: "expired_flow" });
    assert.deepEqual(await (await post("inspect-email", { token })).json(), expected);
    const pass = password();
    assert.equal((await post(redeem, { token, password: pass })).status, signup ? 201 : 200);
    assert.equal((await post("sign-in", { identifier: email, password: pass })).status, 200);
    const plain = signup ? { email: "plain@example.test", username } : body;
    await lab.center.deliverMail();
    assert.equal((await post(action, plain)).status, 202);
    const without = await lab.deliver();
    assert.deepEqual(await (await post("inspect-email", { token: without })).json(), expected);
  });
}
