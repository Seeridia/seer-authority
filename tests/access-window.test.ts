import assert from "node:assert/strict";
import { test } from "node:test";
import { admissionWindow } from "./support/admission-window";

const admission = {
  accessId: "acc_demo12345",
  expiresAt: "2030-01-01T00:10:00.000Z",
  maxAgeSeconds: 60,
};
const start = Date.parse("2030-01-01T00:00:00.000Z");

test("V05 · cache ages from send time, never extends a hard expiry or a failed check", async () => {
  let t = 0;
  let calls = 0;
  const window = admissionWindow(
    admission,
    () => t,
    () => start + t,
  );
  const allow = async () => {
    calls++;
    t += 500;
    return Response.json(admission);
  };
  assert.equal(await window.check("read", allow), true);
  t = 59_999;
  assert.equal(await window.check("read", allow), true);
  assert.equal(calls, 1);
  t = 60_000;
  assert.equal(await window.check("read", allow), true);
  assert.equal(calls, 2);
  assert.equal(await window.check("write", allow), true);
  assert.equal(calls, 3);
  assert.equal(await window.check("write", async () => new Response(null, { status: 503 })), false);
  assert.equal(await window.check("read", allow), true);
  assert.equal(calls, 4);
  t = 599_999;
  assert.equal(await window.check("write", async () => Response.json(admission)), true);
  t++;
  assert.equal(await window.check("read", allow), false);
  assert.equal(calls, 4);
});

test("V05 · a delayed allow cannot undo an intervening denial or local release", async () => {
  for (const action of ["release", "deny", "unavailable"]) {
    const window = admissionWindow(
      admission,
      () => 0,
      () => start,
    );
    const late = Promise.withResolvers<Response>();
    const pending = window.check("write", () => late.promise);
    if (action === "release") window.release();
    else
      assert.equal(
        await window.check(
          "write",
          async () => new Response(null, { status: action === "deny" ? 403 : 503 }),
        ),
        false,
      );
    late.resolve(Response.json(admission));
    assert.equal(await pending, false);
    assert.equal(
      await window.check("read", async () => {
        throw new Error("offline");
      }),
      false,
    );
  }
});

test("V05 · every management action goes online and invalid or mismatched grants fail closed", async () => {
  const row = { ...admission, maxAgeSeconds: 0 };
  const window = admissionWindow(
    row,
    () => 0,
    () => start,
  );
  let calls = 0;
  const allow = async () => {
    calls++;
    return Response.json(row);
  };
  for (let i = 0; i < 3; i++) assert.equal(await window.check("admin", allow), true);
  assert.equal(calls, 3);
  for (const wrong of [
    admission,
    { ...row, accessId: "acc_12345other" },
    { ...row, expiresAt: "invalid" },
    { ...row, expiresAt: new Date(start).toISOString() },
  ]) {
    assert.equal(await window.check("admin", async () => Response.json(wrong)), false);
  }
});

test("V05 · two concurrent positive management checks work in either response order", async () => {
  for (const order of [
    [0, 1],
    [1, 0],
  ] as const) {
    const row = { ...admission, maxAgeSeconds: 0 };
    const gate = admissionWindow(
      row,
      () => 0,
      () => start,
    );
    const waits = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()] as const;
    const checks = waits.map((wait) => gate.check("admin", () => wait.promise));
    for (const i of order) {
      waits[i].resolve(Response.json(row));
      assert.equal(await checks[i], true);
    }
  }
});

test("V05 · a read response that spent its entire lifetime in transit is unusable", async () => {
  let t = 0;
  const gate = admissionWindow(
    admission,
    () => t,
    () => start + t,
  );
  const late = await gate.check("read", async () => {
    t = 60_000;
    return Response.json(admission);
  });
  assert.equal(late, false);
  assert.equal(await gate.check("read", async () => new Response(null, { status: 503 })), false);
  const fresh = async () => Response.json({ ...admission, maxAgeSeconds: 0 });
  assert.equal(await gate.check("read", fresh), true);
  assert.equal(await gate.check("read", async () => new Response(null, { status: 503 })), false);
});
