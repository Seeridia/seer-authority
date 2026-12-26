import assert from "node:assert/strict";
import test from "node:test";
import { enroll, memberLab, memberOrigin, password } from "./support/member";

test("V08 · only the owner can revoke another device and logout-all retires every session", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab);
  const first = await owner.signIn(),
    second = await owner.signIn();
  const stranger = await enroll(lab, "someone"),
    outside = await stranger.signIn();
  const call = (device: typeof first, method: string, path: string, pw?: string) =>
    lab.center.handle(
      new Request(`${memberOrigin}/api/v1/me/${path}`, {
        method,
        headers: {
          origin: memberOrigin,
          cookie: device.cookies(),
          "content-type": "application/json",
        },
        body: pw ? JSON.stringify({ password: pw }) : undefined,
      }),
    );
  const rows = await call(first, "GET", "sessions");
  assert.equal(rows.status, 200);
  const { items } = await rows.json();
  assert.equal(items.length, 2);
  const secondRef = items.find((x: { current: boolean }) => !x.current).id;
  assert.match(secondRef, /^dev_[\w-]{43}$/);
  assert.ok(!JSON.stringify(items).includes((await second.session())?.session.token ?? ""));
  const path = `sessions/${secondRef}`;
  assert.equal((await call(outside, "DELETE", path, stranger.phrase)).status, 204);
  assert.ok(await second.session());
  assert.equal((await call(first, "DELETE", path, password())).status, 403);
  for (let i = 0; i < 2; i++)
    assert.equal((await call(first, "DELETE", path, owner.phrase)).status, 204);
  assert.ok(!(await second.session()));
  assert.ok(await first.session());
  const another = await owner.signIn();
  assert.equal((await call(first, "POST", "logout-all", owner.phrase)).status, 202);
  assert.ok(!(await first.session()) && !(await another.session()));
  assert.ok(await outside.session());
});

test("V08 · device labels use only known browser and platform names", async (t) => {
  const lab = await memberLab(t);
  const member = await enroll(lab, "devices");
  const active = lab.client();
  const marker = "synthetic-private-suffix";
  const sessionLabels = async () => {
    const items = await lab.center.handle(
      new Request(`${memberOrigin}/api/v1/me/sessions`, { headers: { cookie: active.cookies() } }),
    );
    assert.equal(items.status, 200);
    const data = await items.json();
    assert.ok(!JSON.stringify(data).includes(marker));
    return data.items.map((item: { label: string }) => item.label);
  };
  for (const [agent, label] of [
    [
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Chrome/140.0 Safari/537.36",
      "Chrome · macOS",
    ],
    ["Mozilla/5.0 (iPhone; CPU iPhone OS 18_0) Version/18.0 Mobile Safari/604.1", "Safari · iOS"],
    ["Mozilla/5.0 (Windows NT 10) Chrome/140.0 Safari/537.36 Edg/140.0", "Edge · Windows"],
    ["Unrecognized", "未知设备"],
  ] as const) {
    assert.equal(
      (await active.post("sign-in", member.credentials, { "user-agent": `${agent} ${marker}` }))
        .status,
      200,
    );
    assert.deepEqual(await sessionLabels(), [label]);
  }
});

test("V08 · the account security limit is shared between devices and clears at the minute boundary", async (t) => {
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const lab = await memberLab(t),
    owner = await enroll(lab, "window");
  const a = await owner.signIn(),
    b = await owner.signIn();
  const attempt = (browser: typeof a) => browser.post("factor/codes", { password: owner.phrase });
  // The account has no active TOTP. The first eight requests reach the permission check.
  for (let n = 0; n < 8; n++) assert.equal((await attempt(n % 2 ? a : b)).status, 403);
  assert.equal((await attempt(a)).status, 429);
  t.mock.timers.tick(59_999);
  assert.equal((await attempt(b)).status, 429);
  t.mock.timers.tick(1);
  assert.equal((await attempt(a)).status, 403);
});
