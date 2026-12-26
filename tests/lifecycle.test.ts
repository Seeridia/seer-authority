import assert from "node:assert/strict";
import test from "node:test";
import { enroll, memberLab, password } from "./support/member";

const signup = { email: "new@example.test", username: "new_reader" };
test("V07 · only the person confirming a fresh address can choose the first password", async (t) => {
  const { client, deliver, inbox } = await memberLab(t);
  const { post, session } = client();
  const ask = await post("sign-up", signup);
  assert.equal(ask.status, 202);
  assert.equal(ask.headers.get("set-cookie"), null);
  assert.equal(inbox.length, 0);
  const token = await deliver();
  assert.equal(inbox[0]?.kind, "verify");
  const phrase = password();
  assert.equal((await post("verify-email", { token, password: phrase })).status, 201);
  assert.equal((await post("verify-email", { token, password: password() })).status, 400);
  assert.ok(!(await session()));
  const login = await post("sign-in", { identifier: "NEW_reader", password: phrase });
  assert.equal(login.status, 200);
  assert.ok((await session())?.user.emailVerified);
});

test("V07 · reset responses hide account status and one redemption ends all device sessions", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab);
  const a = await owner.signIn(),
    b = await owner.signIn();
  const { post } = lab.client();
  const unknown = await post("forgot-password", { email: "nobody@example.test" });
  const known = await post("forgot-password", { email: owner.email });
  assert.equal(known.status, 202);
  assert.equal(unknown.status, known.status);
  assert.deepEqual(await known.json(), await unknown.json());
  const token = await lab.deliver();
  assert.equal(lab.inbox.at(-1)?.kind, "reset");
  const next = password();
  assert.equal((await post("verify-email", { token, password: next })).status, 400);
  const statuses = await Promise.all(
    [1, 2].map(async () => (await post("reset-password", { token, password: next })).status),
  );
  assert.deepEqual(statuses.sort(), [200, 400]);
  assert.ok(!(await a.session()) && !(await b.session()));
  assert.equal((await post("sign-in", owner.credentials)).status, 401);
  assert.equal((await post("sign-in", { identifier: owner.email, password: next })).status, 200);
  await lab.center.deliverMail();
  assert.equal(lab.inbox.at(-1)?.kind, "password-changed");
});

test("V07 · changing the address needs fresh proof and neither a previous target nor an old reset works", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab);
  const current = await owner.signIn();
  const other = await owner.signIn();
  const reset = await current.post("forgot-password", { email: owner.email });
  assert.equal(reset.status, 202);
  const oldReset = await lab.deliver();
  const email = "next@example.test";
  const change = (address: string, proof = owner.phrase) =>
    current.post("change-email", { email: address, password: proof });
  assert.equal((await change(email, password())).status, 403);
  assert.equal((await change("first@example.test")).status, 202);
  const first = await lab.deliver();
  assert.ok(!(await other.session()));
  assert.equal((await change(email)).status, 202);
  const token = await lab.deliver();
  assert.equal(lab.inbox.at(-1)?.kind, "change");
  assert.equal((await current.post("confirm-change", { token: first })).status, 400);
  assert.equal(
    (await current.post("reset-password", { token: oldReset, password: password() })).status,
    400,
  );
  assert.equal((await current.post("confirm-change", { token })).status, 200);
  assert.ok(!(await current.session()));
  assert.equal((await current.post("sign-in", owner.credentials)).status, 401);
  assert.equal(
    (await current.post("sign-in", { ...owner.credentials, identifier: email })).status,
    200,
  );
  assert.equal((await current.post("confirm-change", { token })).status, 400);
  await lab.center.deliverMail();
  const notice = lab.inbox.at(-1);
  assert.ok(notice?.kind === "email-changed" && notice.to === owner.email);
});

test("V07 · resends supersede old links, rate limits survive retries and lost mail never auto-replays", async (t) => {
  const lab = await memberLab(t);
  const { post } = lab.client();
  const register = () => post("sign-up", signup);
  assert.equal((await register()).status, 202);
  const old = await lab.deliver();
  assert.equal((await register()).status, 202);
  const fresh = await lab.deliver();
  assert.ok(fresh !== old);
  assert.equal((await post("verify-email", { token: old, password: password() })).status, 400);
  await lab.pool.query(
    "UPDATE verification SET expires_at=(clock_timestamp() AT TIME ZONE 'UTC') WHERE identifier LIKE 'seer.verify.%'",
  );
  assert.equal((await post("verify-email", { token: fresh, password: password() })).status, 400);
  let attempts = 0;
  lab.config.mailer = async () => {
    attempts++;
    throw new Error("Test only");
  };
  await register();
  assert.equal((await lab.center.deliverMail()).unknown, 1);
  assert.equal((await lab.center.deliverMail()).unknown, 0);
  assert.equal(attempts, 1);
  lab.config.mailer = async (mail) => {
    lab.inbox.push(mail);
  };
  assert.equal((await register()).status, 202);
  assert.equal(
    (await post("verify-email", { token: await lab.deliver(), password: password() })).status,
    201,
  );
  const limited = await register();
  assert.equal(limited.status, 429);
  assert.ok(limited.headers.has("Retry-After"));
});
test("V07 · grouped aliases and a cross-origin submission cannot bypass the login policy", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab);
  const { post } = lab.client();
  assert.equal(
    (await post("sign-in", owner.credentials, { origin: "https://wrong.test" })).status,
    403,
  );
  const duplicate = await post("sign-up", { email: owner.email, username: "different" });
  assert.equal(duplicate.status, 202);
  const waiting = await lab.center.deliverMail();
  assert.equal(waiting.sent, 0);
  for (let n = 0; n < 8; n++) {
    const res = await post("sign-in", {
      identifier: n % 2 ? owner.email : owner.username,
      password: password(),
    });
    assert.equal(res.status, 401);
  }
  assert.equal((await post("sign-in", owner.credentials)).status, 429);
});
test("V07 · a new username completes the existing client interaction and returns to the right site", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab);
  const { registerClient, registerUser } = await import("./support/fixtures");
  const { agent, relyingParty, inProcess } = await import("./support/protocol");
  const registrar = await registerUser(lab.center, "registrar");
  const client = await registerClient(lab.center, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(
    `${lab.config.origin}/api/auth`,
    client,
    inProcess(lab.center.handle),
  );
  const browser = agent(lab.config.origin, lab.center.handle);
  const start = await rp.begin();
  const login = await browser.visit(start.url);
  const step = await browser.request("/api/v1/interaction", {
    flow: login.searchParams.get("flow"),
    action: "login",
    email: owner.username,
    password: owner.phrase,
  });
  assert.equal(step.status, 200);
  const { location } = await step.json();
  const callback = await browser.submit(new URL(location), { action: "consent", accept: true });
  const { claims } = await rp.redeem(callback, start.checks);
  assert.ok(claims.sub);
});

test("V07 · a username conflict is resolved after proving email ownership without altering public mail delivery", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab, "takenname");
  const { post } = lab.client();
  const email = "a-reader@example.test";
  assert.equal((await post("sign-up", { email, username: owner.username })).status, 202);
  const proof = await lab.deliver();
  const body = { token: proof, password: password() };
  assert.equal((await post("verify-email", body)).status, 409);
  assert.equal((await post("verify-email", { ...body, username: "a_reader" })).status, 201);
  assert.equal((await post("verify-email", { ...body, username: "again" })).status, 400);
  assert.ok(await owner.signIn());
});

test("V07 · a version change voids queued recovery mail before its delivery", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab, "outbox");
  const { post } = await owner.signIn();
  assert.equal((await post("forgot-password", { email: owner.email })).status, 202);
  assert.equal(
    (await post("change-email", { email: "later@example.test", password: owner.phrase })).status,
    202,
  );
  await lab.center.deliverMail();
  assert.deepEqual(
    lab.inbox.map((item) => item.kind),
    ["verify", "change"],
  );
});

test("V07 · reset link inspection checks purpose without using the link or leaking the address", async (t) => {
  const lab = await memberLab(t),
    owner = await enroll(lab, "inspector");
  const { post } = lab.client();
  assert.equal((await post("forgot-password", { email: owner.email })).status, 202);
  const token = await lab.deliver();
  const inspect = () => post("inspect-email", { token });
  const response = await inspect();
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { kind: "reset" });
  assert.equal((await post("reset-password", { token, password: password() })).status, 200);
  assert.equal((await inspect()).status, 400);
});
