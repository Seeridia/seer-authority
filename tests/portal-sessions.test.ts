import assert from "node:assert/strict";
import { test } from "node:test";
import { issuer, origin, postAccess, readerCode, server, userInfo } from "./support/authority";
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
});
