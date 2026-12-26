import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import test from "node:test";
import { database, origin, postAccess, readerCode, server } from "./support/authority";

test("V11–12 · scoped consent revocation, lease expiry, out-of-order acknowledgments and stale read rejection", async () => {
  const first = await readerCode("withdrawn");
  const second = await readerCode("other");
  const { id_token } = await (await first.exchange()).json();
  const current = await postAccess("exchange", first.client.service, { idToken: id_token });
  assert.equal(current.status, 201);
  const { accessId } = await current.json();
  const claims = async (service: string) =>
    (await (await postAccess("notices", service, { action: "claim" })).json()).items;
  const ack = async (service: string, id: string, lease: string) =>
    postAccess("notices", service, { action: "ack", id, lease });
  const key = randomUUID();
  let version = "";
  const get = (cookie: string, del = false) =>
    server.handle(
      new Request(`${origin}/api/v1/me/consents${del ? `/${first.client.id}` : ""}`, {
        method: del ? "DELETE" : "GET",
        headers: { cookie, origin, "if-match": `"${version}"`, "idempotency-key": key },
      }),
    );
  const list = await (await get(first.user.cookie)).json();
  assert.equal(list.items[0]?.clientId, first.client.id);
  version = (await (await get(second.user.cookie)).json()).items[0].version;
  assert.equal((await get(first.user.cookie, true)).status, 412);
  version = list.items[0].version;
  assert.equal((await get(second.user.cookie, true)).status, 404);
  const revoke = await get(first.user.cookie, true);
  assert.equal(revoke.status, 202);
  assert.deepEqual(await revoke.json(), await (await get(first.user.cookie, true)).json());
  assert.deepEqual(await claims(second.client.service), []);
  const [[event]] = await Promise.all([claims(first.client.service)]);
  assert.equal(event.accessId, accessId);
  assert.deepEqual(await claims(first.client.service), []);
  assert.equal((await postAccess("check", first.client.service, { accessId })).status, 403);
  const expire = () =>
    database.pool.query(
      "update revocation_outbox set due = now()-interval '1 second' where id=$1",
      [event.id],
    );
  await expire();
  await ack(first.client.service, event.id, event.lease);
  const [later] = await claims(first.client.service);
  assert.notEqual(later.lease, event.lease);
  await ack(first.client.service, event.id, event.lease);
  await ack(second.client.service, event.id, later.lease);
  const state = async () =>
    (await database.pool.query("select state from revocation_outbox where id=$1", [event.id]))
      .rows[0].state;
  assert.equal(await state(), "leased");
  for (let i = 0; i < 2; i++)
    assert.equal((await ack(first.client.service, event.id, later.lease)).status, 204);
  assert.equal(await state(), "sent");
  assert.deepEqual((await (await get(first.user.cookie)).json()).items, []);
});
test("V12 · delivery budget exhausted raises an audit event without restoring access", async () => {
  const { client, user, exchange } = await readerCode("unreachable");
  const { id_token } = await (await exchange()).json();
  const { accessId } = await (
    await postAccess("exchange", client.service, { idToken: id_token })
  ).json();
  await server.withdraw(user.id, client.id);
  const claim = () => postAccess("notices", client.service, { action: "claim" });
  await claim();
  await database.pool.query(
    "UPDATE revocation_outbox SET attempts=6,due=now()-interval '1 second' WHERE access_id=$1",
    [accessId],
  );
  assert.deepEqual(await (await claim()).json(), { items: [] });
  const log = await database.pool.query(
    "SELECT count(*) AS n FROM audit_event WHERE action='notice.delivery' AND target=$1",
    [client.id],
  );
  assert.equal(log.rows[0].n, "1");
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
});
