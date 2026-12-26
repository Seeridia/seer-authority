import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test, { type TestContext } from "node:test";
import { eq } from "drizzle-orm";
import * as OTP from "otpauth";
import { configureIdentity } from "@/server/authority";
import { session, twoFactor, user } from "@/server/db/auth-schema";
import { authorityAdmin, principal } from "@/server/db/schema";
import { bootstrapAdmin } from "@/server/identity/bootstrap";
import { spendBackup } from "@/server/identity/private-session";
import { enroll, memberLab, memberOrigin, password } from "./support/member";

const codeAt = (device: OTP.TOTP, offset = 0) =>
  device.generate({ timestamp: Date.now() + offset * 30_000 });
function parseDevice(uri: string) {
  const candidate = OTP.URI.parse(uri);
  if (!(candidate instanceof OTP.TOTP)) throw new Error("Expected enrollment URI");
  return candidate;
}
async function activate(t: TestContext) {
  // Pin the clock for adjacent 30-second windows, including database waits.
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const lab = await memberLab(t),
    member = await enroll(lab, "authenticator");
  const a = await member.signIn(),
    b = await member.signIn();
  const id = (await a.session())?.user.id;
  if (!id) throw new Error("Missing account");
  const proof = { password: member.phrase };
  const start = await a.post("factor/start", proof);
  assert.equal(start.status, 200);
  assert.ok(start.headers.get("cache-control")?.includes("no-store"));
  const { id: enrollmentId, totpURI, backupCodes, qr } = await start.json();
  assert.equal(backupCodes, undefined);
  assert.ok(qr?.startsWith("data:image/png;base64,"));
  const device = parseDevice(totpURI);
  assert.ok(!(await lab.center.db.select().from(user).where(eq(user.id, id)))[0]?.twoFactorEnabled);
  assert.equal((await lab.center.db.select().from(twoFactor)).length, 0);
  const code = codeAt(device, -1);
  assert.equal((await b.post("factor/confirm", { id: enrollmentId, code })).status, 400);
  const done = await a.post("factor/confirm", { id: enrollmentId, code });
  assert.equal(done.status, 200);
  const codes = (await done.json()).backupCodes as string[];
  assert.ok(codes.length >= 8 && new Set(codes).size === codes.length);
  assert.equal((await a.post("factor/confirm", { id: enrollmentId, code })).status, 400);
  assert.ok(!(await a.session()) && !(await b.session()));
  assert.equal((await lab.center.db.select().from(session)).length, 0);
  return { lab, member, id, device, codes, proof, setupCode: code };
}
type Fixture = Awaited<ReturnType<typeof activate>>;
async function challenge(f: Fixture) {
  const browser = f.lab.client();
  const start = await browser.post("sign-in", f.member.credentials);
  assert.equal(start.status, 202);
  const ticket = new URL((await start.json()).location, memberOrigin).searchParams.get("ticket");
  return { browser, finish: (code: string) => browser.post("complete-login", { ticket, code }) };
}

test("V09 · only a verified factor activates, setup codes cannot log in and rotation invalidates the old set", async (t) => {
  const f = await activate(t);
  const replay = await challenge(f);
  assert.equal((await replay.finish(f.setupCode)).status, 401);
  const { browser, finish } = await challenge(f);
  const code = codeAt(f.device);
  assert.equal((await finish(code)).status, 200);
  assert.equal((await browser.post("factor/codes", { ...f.proof, code })).status, 403);
  const refreshed = await browser.post("factor/codes", { ...f.proof, code: codeAt(f.device, 1) });
  assert.equal(refreshed.status, 200);
  const { backupCodes } = await refreshed.json();
  assert.ok(backupCodes.length && !backupCodes.some((c: string) => f.codes.includes(c)));
  const denied = await browser.post("factor/recover", {
    ...f.member.credentials,
    backupCode: f.codes[0],
  });
  assert.equal(denied.status, 401);
  assert.ok(await browser.session());
  assert.equal((await browser.post("factor/codes", f.proof)).status, 403);
  assert.equal((await browser.post("factor/disable", f.proof)).status, 404);
});

test("V09 · recovery spends one backup code, stops the old authenticator, and does not mint a login for an admin", async (t) => {
  const f = await activate(t);
  await f.lab.center.db.insert(authorityAdmin).values({ userId: f.id });
  const first = await challenge(f);
  assert.equal((await first.finish(codeAt(f.device))).status, 200);
  const inFlight = await challenge(f);
  const recover = f.lab.client(),
    other = f.lab.client();
  const evidence = { ...f.member.credentials, backupCode: f.codes[0] };
  assert.equal(
    (await recover.post("factor/recover", { ...evidence, password: password() })).status,
    401,
  );
  const outcomes = await Promise.all([
    recover.post("factor/recover", evidence),
    other.post("factor/recover", evidence),
  ]);
  assert.deepEqual(outcomes.map((r) => r.status).sort(), [200, 401]);
  const winner = outcomes[0]?.status === 200 ? recover : other;
  const result = outcomes.find((r) => r.ok);
  if (!result) throw new Error("No recovery result");
  const { totpURI, id } = await result.json();
  assert.ok(!(await first.browser.session()) && !(await winner.session()));
  assert.equal((await f.lab.center.db.select().from(session)).length, 0);
  assert.equal((await inFlight.finish(codeAt(f.device, 1))).status, 401);
  assert.equal((await other.post("sign-in", f.member.credentials)).status, 401);
  assert.equal((await winner.post("factor/recover", evidence)).status, 401);
  const replacement = parseDevice(totpURI);
  const wrong = codeAt(replacement, -9);
  assert.equal((await winner.post("factor/confirm", { id, code: wrong })).status, 403);
  assert.equal((await f.lab.center.db.select().from(session)).length, 0);
  const confirmed = await winner.post("factor/confirm", { id, code: codeAt(replacement, -1) });
  assert.equal(confirmed.status, 200);
  assert.ok(!(await winner.session()));
  assert.equal((await f.lab.center.db.select().from(session)).length, 0);
  assert.equal(
    (await winner.post("factor/recover", { ...evidence, backupCode: f.codes[1] })).status,
    401,
  );
  const login = await challenge(f);
  assert.equal((await login.finish(codeAt(replacement))).status, 200);
  assert.ok((await login.browser.session())?.user.id === f.id);
  assert.ok(
    (await f.lab.center.db.select().from(user).where(eq(user.id, f.id)))[0]?.twoFactorEnabled,
  );
  assert.equal((await f.lab.center.db.select().from(authorityAdmin)).length, 1);
  await f.lab.center.deliverMail();
  assert.ok(f.lab.inbox.filter((item) => item.kind === "factor-changed").length >= 2);
});

test("V09 · starting a normal replacement preserves the old device until a new TOTP is verified", async (t) => {
  const f = await activate(t);
  const { browser, finish } = await challenge(f);
  assert.equal((await finish(codeAt(f.device))).status, 200);
  assert.equal((await browser.post("factor/start", f.proof)).status, 403);
  const current = await f.lab.center.db.select().from(twoFactor);
  const began = await browser.post("factor/start", { ...f.proof, code: codeAt(f.device, 1) });
  assert.equal(began.status, 200);
  const { id, totpURI } = await began.json();
  const candidate = parseDevice(totpURI);
  const [still] = await f.lab.center.db.select().from(twoFactor);
  assert.ok(still?.verified && still.id === current[0]?.id && still.secret === current[0]?.secret);
  assert.equal(
    (await browser.post("factor/confirm", { id, code: codeAt(candidate, -1) })).status,
    200,
  );
  const [now] = await f.lab.center.db.select().from(twoFactor);
  assert.ok(now?.verified && now.id !== still.id && now.secret !== still.secret);
  assert.ok(!(await browser.session()));
});

test("V08 · password change rechecks the active credential, retires every device and notifies", async (t) => {
  const lab = await memberLab(t);
  const member = await enroll(lab);
  const a = await member.signIn(),
    b = await member.signIn();
  const next = password();
  assert.equal(
    (await a.post("change-password", { password: password(), newPassword: next })).status,
    403,
  );
  assert.equal(
    (await a.post("change-password", { password: member.phrase, newPassword: next })).status,
    200,
  );
  assert.ok(!(await a.session()) && !(await b.session()));
  assert.equal((await a.post("sign-in", member.credentials)).status, 401);
  assert.equal(
    (await a.post("sign-in", { identifier: member.username, password: next })).status,
    200,
  );
  await lab.center.deliverMail();
  assert.equal(lab.inbox.at(-1)?.kind, "password-changed");
});

test("V09 · stale tabs cannot cancel or confirm a different enrollment in the same cookie jar", async (t) => {
  const lab = await memberLab(t);
  const member = await enroll(lab);
  const browser = await member.signIn();
  const proof = { password: member.phrase };
  const start = async () => {
    const response = await browser.post("factor/start", proof);
    assert.equal(response.status, 200);
    const { id, totpURI } = await response.json();
    assert.ok(/^[\w-]{24}$/.test(id));
    return { id, device: parseDevice(totpURI) };
  };
  const previous = await start(),
    active = await start();
  assert.notEqual(previous.id, active.id);
  assert.equal((await browser.post("factor/cancel", {})).status, 400);
  assert.ok(browser.jar.has(`__Host-seer.enroll.${previous.id}`));
  assert.equal(
    (await browser.post("factor/confirm", { id: previous.id, code: codeAt(previous.device) }))
      .status,
    400,
  );
  assert.equal((await browser.post("factor/cancel", { id: previous.id })).status, 400);
  const cookie = `__Host-seer.enroll.${active.id}`;
  browser.jar.set(`__Host-seer.enroll.${previous.id}`, browser.jar.get(cookie) ?? "");
  assert.equal((await browser.post("factor/cancel", { id: previous.id })).status, 400);
  const code = codeAt(active.device);
  assert.equal((await browser.post("factor/confirm", { id: previous.id, code })).status, 400);
  const thief = lab.client();
  thief.jar.set(cookie, browser.jar.get(cookie) ?? "");
  assert.equal((await thief.post("factor/cancel", { id: active.id })).status, 403);
  assert.equal((await browser.post("factor/confirm", { id: active.id, code })).status, 200);
  assert.equal(browser.jar.has(cookie), false);
});

test("V09 · the last recovery code survives a lost preview, and the continuation survives cancellation, expiry and password reset", async (t) => {
  const f = await activate(t);
  const { center, config } = f.lab;
  const { db } = center;
  await db.insert(authorityAdmin).values({ userId: f.id });
  await db.transaction(async (tx) => {
    const auth = configureIdentity(tx, config);
    for (const code of f.codes.slice(1)) await spendBackup(tx, auth, f.id, code);
  });
  const remaining = async () =>
    (await center.auth.api.viewBackupCodes({ body: { userId: f.id } })).backupCodes.length;
  const suspended = async () =>
    (await db.select().from(twoFactor).where(eq(twoFactor.userId, f.id)))[0]?.verified === false;
  const evidence = { ...f.member.credentials, backupCode: f.codes[0] };
  const browser = f.lab.client();
  const attempt = () => browser.post("factor/recover", evidence);
  assert.equal((await attempt()).status, 202);
  assert.equal(await remaining(), 1);
  assert.equal(await suspended(), false);
  const preflight = await attempt();
  assert.equal(preflight.status, 202);
  assert.ok(preflight.headers.get("cache-control")?.includes("no-store"));
  const { continuationCode, totpURI } = await preflight.json();
  assert.ok(/^[\w-]{43}$/.test(continuationCode));
  assert.equal(totpURI, undefined);
  const resume = { ...f.member.credentials, continuationCode };
  assert.equal((await browser.post("factor/resume", resume)).status, 401);
  assert.equal(
    (
      await browser.post("factor/recover", {
        ...evidence,
        continuationCode: randomBytes(32).toString("base64url"),
      })
    ).status,
    401,
  );
  assert.equal(await remaining(), 1);
  // Lost activation response. The next browser has no enrollment cookie.
  assert.equal(
    (await browser.post("factor/recover", { ...evidence, continuationCode })).status,
    200,
  );
  assert.equal(await remaining(), 0);
  assert.equal(await suspended(), true);
  t.mock.timers.tick(61_000);
  const other = f.lab.client();
  const restart = () => other.post("factor/resume", resume);
  assert.equal((await attempt()).status, 401);
  assert.equal(
    (await other.post("factor/resume", { ...resume, password: password() })).status,
    401,
  );
  assert.equal(
    (
      await other.post("factor/resume", {
        ...resume,
        continuationCode: randomBytes(32).toString("base64url"),
      })
    ).status,
    401,
  );
  const replacement = await restart();
  assert.equal(replacement.status, 200);
  const { id } = await replacement.json();
  assert.equal((await other.post("factor/cancel", { id })).status, 200);
  assert.equal((await other.post("factor/cancel", { id })).status, 400);
  assert.equal(await suspended(), true);
  const temporary = await restart();
  assert.equal(temporary.status, 200);
  const expired = await temporary.json();
  t.mock.timers.tick(301_000);
  assert.equal(
    (
      await other.post("factor/confirm", {
        id: expired.id,
        code: codeAt(parseDevice(expired.totpURI)),
      })
    ).status,
    400,
  );
  assert.equal((await other.post("forgot-password", { email: f.member.email })).status, 202);
  const next = password();
  assert.equal(
    (await other.post("reset-password", { token: await f.lab.deliver(), password: next })).status,
    200,
  );
  assert.equal((await restart()).status, 401);
  resume.password = next;
  f.member.credentials.password = next;
  assert.equal((await other.post("sign-in", f.member.credentials)).status, 401);
  const resumed = await restart();
  assert.equal(resumed.status, 200);
  assert.equal(await db.$count(session), 0);
  const last = await resumed.json();
  const device = parseDevice(last.totpURI);
  assert.equal(
    (await other.post("factor/confirm", { id: last.id, code: codeAt(device, -1) })).status,
    200,
  );
  assert.equal(await db.$count(session), 0);
  assert.equal((await restart()).status, 401);
  assert.equal(await db.$count(authorityAdmin), 1);
  const login = await challenge(f);
  assert.equal((await login.finish(codeAt(device))).status, 200);
});

test("V09 · both factor lockouts block login and reauthentication until expiry without consuming a valid step", async (t) => {
  const f = await activate(t);
  const { db } = f.lab.center;
  const signed = await challenge(f);
  assert.equal((await signed.finish(codeAt(f.device))).status, 200);
  const code = codeAt(f.device, 1);
  const sensitive = () => signed.browser.post("factor/codes", { ...f.proof, code });
  const future = new Date(Date.now() + 60_000);
  await db.update(twoFactor).set({ lockedUntil: future }).where(eq(twoFactor.userId, f.id));
  const native = await challenge(f);
  assert.equal((await native.finish(code)).status, 429);
  assert.equal((await sensitive()).status, 403);
  await db.update(twoFactor).set({ lockedUntil: null }).where(eq(twoFactor.userId, f.id));
  await db.update(principal).set({ retryAt: future }).where(eq(principal.userId, f.id));
  const business = await challenge(f);
  assert.equal((await business.finish(code)).status, 429);
  assert.equal((await sensitive()).status, 403);
  await db
    .update(principal)
    .set({ retryAt: new Date(0) })
    .where(eq(principal.userId, f.id));
  assert.equal((await sensitive()).status, 200);
  assert.equal((await (await challenge(f)).finish(code)).status, 401);
});

test("V09 · consecutive rejected steps across login and sensitive actions share the same budget", async (t) => {
  const f = await activate(t);
  const signed = await challenge(f);
  assert.equal((await signed.finish(codeAt(f.device))).status, 200);
  for (let i = 0; i < 3; i++)
    assert.equal((await (await challenge(f)).finish(f.setupCode)).status, 401);
  for (let i = 0; i < 2; i++)
    assert.equal(
      (await signed.browser.post("factor/codes", { ...f.proof, code: f.setupCode })).status,
      403,
    );
  const locked = await challenge(f);
  assert.equal((await locked.finish(codeAt(f.device, 1))).status, 429);
  t.mock.timers.tick(61_000);
  assert.equal((await (await challenge(f)).finish(codeAt(f.device))).status, 200);
});

test("V09 · resetting a password, replacing a factor or changing an address retires the owner's unspent grant", async (t) => {
  const f = await activate(t);
  const { center, config } = f.lab;
  const directory = await mkdtemp(join(tmpdir(), "seer-grants-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const issue = (name: string) =>
    bootstrapAdmin(center.db, config, {
      userId: f.id,
      file: join(directory, name),
      action: "issue",
    });
  const complete = (name: string, code: string, backupCode: string) =>
    bootstrapAdmin(center.db, config, {
      userId: f.id,
      file: join(directory, name),
      action: "complete",
      proof: { ...f.proof, code, backupCode },
    });
  const backup = f.codes[0];
  assert.ok(backup);
  assert.equal(await issue("before-reset"), "issued");
  const browser = f.lab.client();
  assert.equal((await browser.post("forgot-password", { email: f.member.email })).status, 202);
  const next = password();
  assert.equal(
    (await browser.post("reset-password", { token: await f.lab.deliver(), password: next })).status,
    200,
  );
  f.proof.password = next;
  f.member.credentials.password = next;
  assert.equal(await complete("before-reset", codeAt(f.device), backup), "denied");
  assert.equal(await issue("before-factor"), "issued");
  const first = await challenge(f);
  assert.equal((await first.finish(codeAt(f.device))).status, 200);
  const started = await first.browser.post("factor/start", {
    ...f.proof,
    code: codeAt(f.device, 1),
  });
  assert.equal(started.status, 200);
  const { id, totpURI } = await started.json();
  const device = parseDevice(totpURI);
  const activated = await first.browser.post("factor/confirm", { id, code: codeAt(device, -1) });
  assert.equal(activated.status, 200);
  const replacement = (await activated.json()).backupCodes[0];
  assert.equal(await complete("before-factor", codeAt(device), replacement), "denied");
  assert.equal(await issue("before-address"), "issued");
  const current = await challenge(f);
  assert.equal((await current.finish(codeAt(device))).status, 200);
  assert.equal(
    (
      await current.browser.post("change-email", {
        ...f.proof,
        code: codeAt(device, 1),
        email: "replacement@example.test",
      })
    ).status,
    202,
  );
  assert.equal(await issue("pending"), "denied");
  assert.equal(
    (await current.browser.post("confirm-change", { token: await f.lab.deliver() })).status,
    200,
  );
  t.mock.timers.tick(61_000);
  assert.equal(await complete("before-address", codeAt(device), replacement), "denied");
  assert.equal(await issue("current"), "issued");
  assert.equal(await complete("current", codeAt(device), replacement), "completed");
});
