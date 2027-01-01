import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import {
  database,
  issuer,
  origin,
  postAccess,
  readerCode,
  server,
  userInfo,
} from "./support/authority";
import { registerClient, registerUser } from "./support/fixtures";
import { agent, inProcess, relyingParty } from "./support/protocol";

test("P4/P13/P16 · exit one app on one device, then retire only other devices", async () => {
  const owner = await registerUser(server, "sessionowner");
  const one = await registerClient(server, owner, "reader", "https://one.test");
  const two = await registerClient(server, owner, "reader", "https://two.test");
  const here = agent(origin, server.handle),
    there = agent(origin, server.handle);
  async function admit(device: typeof here, app: typeof one) {
    const rp = await relyingParty(issuer, app, inProcess(server.handle));
    const { url, checks } = await rp.begin("consent");
    let step = await device.visit(url);
    if (step.pathname === "/sign-in")
      step = await device.submit(step, {
        action: "login",
        email: owner.email,
        password: owner.password,
      });
    const callback = await device.submit(step, { action: "consent", accept: true });
    const { tokens } = await rp.redeem(callback, checks);
    const result = await postAccess("exchange", app.service, { idToken: tokens.id_token });
    assert.equal(result.status, 201);
    const { accessId } = await result.json();
    return async () => (await postAccess("check", app.service, { accessId })).status;
  }
  const a = await admit(here, one),
    b = await admit(here, two),
    c = await admit(there, one);
  const list = async () => here.request("/api/v1/me/sessions").then((r) => r.json());
  const current = (await list()).items.find((d: { current: boolean }) => d.current);
  assert.equal(current.apps.length, 2);
  const cookie = [...here.jar].map(([key, value]) => `${key}=${value}`).join("; ");
  const { context } = await here.request("/api/v1/me/profile").then((r) => r.json());
  const headers = {
    cookie,
    origin,
    "content-type": "application/json",
    "if-match": `"${context}"`,
  };
  const remove = (password: string) =>
    server.handle(
      new Request(`${origin}/api/v1/me/sessions/${current.id}/apps/${one.id}`, {
        method: "DELETE",
        headers,
        body: JSON.stringify({ password }),
      }),
    );
  assert.equal((await remove("wrong")).status, 403);
  assert.equal(await a(), 200);
  assert.equal((await remove(owner.password)).status, 204);
  assert.deepEqual(await Promise.all([a(), b(), c()]), [403, 200, 200]);
  const receipts = async (browser = here) => {
    const response = await browser.request("/api/v1/me/logout-notices");
    assert.equal(response.status, 200);
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    return (await response.json()).items;
  };
  const [first] = await receipts();
  assert.equal(first.state, "pending");
  assert.equal(first.name, one.name);
  assert.deepEqual(Object.keys(first).sort(), ["action", "at", "host", "name", "ref", "state"]);
  assert.equal(first.host, "one.test");
  assert.equal(first.action, "application.logout");
  assert.ok(first.ref && !first.ref.includes(one.id));
  const outsider = await readerCode("receiptreader");
  assert.deepEqual(await receipts(outsider.browser), []);
  const claimed = await postAccess("notices", one.service, { action: "claim" });
  const [notice] = (await claimed.json()).items;
  assert.equal((await receipts())[0].state, "pending");
  await postAccess("notices", one.service, { action: "ack", id: notice.id, lease: notice.lease });
  assert.deepEqual((await receipts())[0], { ...first, state: "acknowledged" });
  assert.equal((await here.request("/api/v1/me/consents").then((r) => r.json())).items.length, 2);
  assert.equal(
    (await here.request("/api/v1/me/logout-others", { password: owner.password })).status,
    412,
  );
  assert.equal(
    (
      await server.handle(
        new Request(`${origin}/api/v1/me/logout-others`, {
          method: "POST",
          headers,
          body: JSON.stringify({ password: owner.password }),
        }),
      )
    ).status,
    204,
  );
  assert.equal((await list()).items.length, 1);
  assert.equal(await b(), 200);
  assert.equal(await c(), 403);
  assert.equal((await there.request("/api/v1/me/sessions")).status, 403);
  assert.equal((await there.request("/api/v1/me/logout-notices")).status, 403);
  assert.deepEqual(
    (await receipts()).map((item: { state: string }) => item.state),
    ["pending", "acknowledged"],
  );
});

test("P16 · a redeemed OAuth token is visible without admission, revoked tokens disappear", async () => {
  const { browser, exchange, client, user } = await readerCode("tokenonly");
  const token = await exchange();
  assert.equal(token.status, 200);
  const { access_token } = await token.json();
  assert.equal((await userInfo(access_token)).status, 200);
  const apps = async () => {
    const data = await browser.request("/api/v1/me/sessions").then((r) => r.json());
    return data.items.find((d: { current: boolean }) => d.current);
  };
  const current = await apps();
  assert.deepEqual(
    current.apps.map((a: { id: string }) => a.id),
    [client.id],
  );
  const { context } = await browser.request("/api/v1/me/profile").then((r) => r.json());
  const cookie = [...browser.jar].map(([key, value]) => `${key}=${value}`).join("; ");
  const response = await server.handle(
    new Request(`${origin}/api/v1/me/sessions/${current.id}/apps/${client.id}`, {
      method: "DELETE",
      headers: { cookie, origin, "content-type": "application/json", "if-match": `"${context}"` },
      body: JSON.stringify({ password: user.password }),
    }),
  );
  assert.equal(response.status, 204);
  assert.notEqual((await userInfo(access_token)).status, 200);
  assert.deepEqual((await apps()).apps, []);
  const notices = await browser.request("/api/v1/me/logout-notices");
  assert.deepEqual((await notices.json()).items, []);
});

test("Personal sign-out · a stale tab cannot retire the current browser account", async () => {
  const first = await registerUser(server, "beforechange");
  const current = await registerUser(server, "afterchange");
  const profile = (cookie: string) =>
    server.handle(new Request(origin + "/api/v1/me/profile", { headers: { cookie, origin } }));
  const { context: old } = await (await profile(first.cookie)).json();
  const { context } = await (await profile(current.cookie)).json();
  const exit = (version: string) =>
    server.handle(
      new Request(origin + "/api/auth/sign-out", {
        method: "POST",
        headers: {
          cookie: current.cookie,
          origin,
          "content-type": "application/json",
          "if-match": `"${version}"`,
        },
        body: "{}",
      }),
    );
  const rejected = await exit(old);
  assert.equal(rejected.status, 412);
  assert.equal(rejected.headers.get("set-cookie"), null);
  assert.equal((await profile(current.cookie)).status, 200);
  assert.equal((await exit(context)).status, 200);
  assert.notEqual((await profile(current.cookie)).status, 200);
  assert.equal((await profile(first.cookie)).status, 200);
});

test("Logout receipts · all deliveries for an operation must agree, failed takes precedence and 24h is the limit", async () => {
  const { user, client, browser } = await readerCode("multinotice");
  const op = randomUUID();
  await database.pool.query(
    "INSERT INTO audit_event (id,request_id,actor,action,decision,reason,operation_id) VALUES ($1,$2,$3,'session.revoke-others','allowed','applied',$4)",
    [randomUUID(), randomUUID(), user.id, op],
  );
  for (const state of ["sent", "ready"]) {
    await database.pool.query(
      "INSERT INTO revocation_outbox (id, access_id, operation_id, client_id, state) values ($1,$2,$3,$4,$5)",
      [randomUUID(), randomUUID(), op, client.id, state],
    );
  }
  const receipts = async () =>
    (await (await browser.request("/api/v1/me/logout-notices")).json()).items;
  const pending = await receipts();
  assert.equal(pending.length, 1);
  assert.equal(pending[0].state, "pending");
  assert.equal(pending[0].action, "session.revoke-others");
  await database.pool.query(
    "update revocation_outbox set state='failed' where operation_id=$1 and state='ready'",
    [op],
  );
  assert.deepEqual(await receipts(), [{ ...pending[0], state: "failed" }]);
  await database.pool.query("update revocation_outbox set state='sent' where operation_id=$1", [
    op,
  ]);
  assert.deepEqual(await receipts(), [{ ...pending[0], state: "acknowledged" }]);
  const expired = randomUUID();
  await database.pool.query(
    "INSERT INTO audit_event (id,request_id,actor,action,decision,reason,operation_id,at) VALUES ($1,$2,$3,'session.revoke-others','allowed','applied',$4,now()-interval '24 hours')",
    [randomUUID(), randomUUID(), user.id, expired],
  );
  await database.pool.query(
    "INSERT INTO revocation_outbox (id, access_id, operation_id, client_id, state) values ($1,$2,$3,$4,'failed')",
    [randomUUID(), randomUUID(), expired, client.id],
  );
  assert.deepEqual(await receipts(), [{ ...pending[0], state: "acknowledged" }]);
});
