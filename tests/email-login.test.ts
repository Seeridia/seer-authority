import assert from "node:assert/strict";
import test from "node:test";
import { eq, like } from "drizzle-orm";
import { createAuthority } from "@/server/authority";
import { account, user, verification } from "@/server/db/auth-schema";
import { mailJob, membership } from "@/server/db/schema";
import { githubProofCookie } from "@/server/identity/common";
import { registerClient, registerUser } from "./support/fixtures";
import { enroll, memberLab, memberOrigin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

type Lab = Awaited<ReturnType<typeof memberLab>>;
type Post = (name: string, body: object) => Promise<Response>;
const base = "/api/v1/identity/";

async function begin(lab: Lab, post: Post, email: string, extra: object = {}) {
  const result = await post("email/start", { email, ...extra });
  assert.equal(result.status, 202);
  const body = await result.json();
  assert.deepEqual(Object.keys(body), ["ticket"]);
  const ticket: string = body.ticket;
  assert.match(ticket, /^[\w-]{24}$/);
  assert.match(result.headers.get("set-cookie") ?? "", /Secure; HttpOnly; Path=\/; SameSite=Lax/);
  await lab.center.deliverMail();
  const mail = lab.inbox.at(-1);
  assert.ok(mail?.kind === "verify" && "code" in mail && mail.to === email);
  assert.match(mail.code, /^\d{6}$/);
  return { ticket, code: mail.code };
}

test("Email · only verified addresses can choose a handle, concurrent creation has one winner", async (t) => {
  const lab = await memberLab(t);
  await enroll(lab, "taken");
  const device = lab.client();
  const { post } = device;
  const email = "first@example.test";
  const input = await begin(lab, post, email);
  const { ticket } = input;
  const create = { ticket, username: "First.Reader" };
  assert.equal((await post("email/create", create)).status, 400);
  assert.equal((await lab.client().post("email/verify", input)).status, 400);
  assert.deepEqual(await (await post("email/verify", input)).json(), { signup: true });
  assert.equal((await post("email/verify", input)).status, 400);
  assert.equal((await post("email/create", { ticket, username: "TAKEN" })).status, 409);
  assert.equal(await device.session(), null);
  const results = await Promise.all([post("email/create", create), post("email/create", create)]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const signed = await device.session();
  assert.ok(signed?.user.emailVerified);
  assert.equal(signed.user.email, email);
  assert.equal(signed.user.username, "first.reader");
  for (const table of [membership, account])
    assert.equal(
      (await lab.center.db.select().from(table).where(eq(table.userId, signed.user.id))).length,
      0,
    );
  const next = lab.client();
  const repeat = await begin(lab, next.post, email);
  assert.equal((await next.post("email/verify", repeat)).status, 200);
  assert.equal((await next.session())?.user.id, signed.user.id);
  assert.equal((await next.post("email/verify", repeat)).status, 400);
});

test("Email · initial password needs a fresh mailbox proof bound to the new session", async (t) => {
  const lab = await memberLab(t);
  const device = lab.client();
  const email = "setup@example.test";
  const first = await begin(lab, device.post, email);
  assert.equal((await device.post("email/verify", first)).status, 200);
  assert.equal(
    (await device.post("email/create", { ticket: first.ticket, username: "setup" })).status,
    200,
  );
  const proof = device.jar.get(githubProofCookie);
  assert.ok(proof);
  device.jar.delete(githubProofCookie);
  const newPassword = password();
  assert.equal((await device.post("change-password", { newPassword })).status, 403);
  const other = lab.client();
  const challenge = await begin(lab, other.post, email);
  assert.equal((await other.post("email/verify", challenge)).status, 200);
  const current = other.jar.get(githubProofCookie);
  assert.ok(current);
  other.jar.set(githubProofCookie, proof);
  assert.equal((await other.post("change-password", { newPassword })).status, 403);
  other.jar.set(githubProofCookie, current);
  assert.equal((await other.post("change-password", { newPassword })).status, 200);
  const signed = lab.client();
  assert.equal(
    (await signed.post("sign-in", { identifier: email, password: newPassword })).status,
    200,
  );
  assert.equal((await signed.post("change-password", { newPassword: password() })).status, 403);
});

test("Email · encrypted queue, replacement, cancellation, expiry, attempt and source checks", async (t) => {
  const lab = await memberLab(t);
  const { post } = lab.client();
  const email = "verify@example.test";
  assert.equal(
    (await post("email/start", { email }, { origin: "https://other.test" })).status,
    403,
  );
  assert.equal((await post("email/start", { email: "test@github.seer.invalid" })).status, 400);
  assert.equal((await post("email/start", { email, username: "test" })).status, 400);
  const pending = await post("email/start", { email });
  assert.equal(pending.status, 202);
  const queue = await lab.center.db.select().from(mailJob);
  assert.ok(queue[0]?.payload && !queue[0].payload.includes(email));
  const input = await begin(lab, post, email);
  assert.equal(lab.inbox.length, 1);
  assert.equal(
    (await post("email/verify", { ...(await pending.json()), code: input.code })).status,
    400,
  );
  const wrong = { ...input, code: input.code === "000000" ? "999999" : "000000" };
  for (let i = 0; i < 5; i++) {
    const result = await post("email/verify", wrong);
    assert.equal((await result.json()).code, i === 4 ? "expired_code" : "invalid_code");
  }
  assert.equal((await post("email/verify", input)).status, 400);
  const cancelled = await begin(lab, post, email);
  assert.ok((await post("email/cancel", { ticket: cancelled.ticket })).ok);
  assert.equal((await post("email/verify", cancelled)).status, 400);
  const stale = await begin(lab, post, email);
  await lab.center.db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(like(verification.identifier, "seer.email-login.%"));
  assert.equal((await post("email/verify", stale)).status, 400);
  assert.equal((await post("email/start", { email })).status, 429);
});

test("Email · old proofs cannot log in disabled, unverified, switched or newly claimed identities", async (t) => {
  const lab = await memberLab(t);
  const owner = await registerUser(lab.center, "owner");
  const device = lab.client();
  const { post } = device;
  const old = await begin(lab, post, owner.email);
  await lab.center.disableAccount(owner.id, true);
  await lab.center.disableAccount(owner.id, false);
  assert.equal((await post("email/verify", old)).status, 401);
  const unknown = await begin(lab, post, "other@example.test", { loginOnly: true });
  assert.equal((await post("email/verify", unknown)).status, 401);
  const pending = await registerUser(lab.center, "pending", { unverified: true });
  const unverified = await begin(lab, post, pending.email);
  assert.equal((await post("email/verify", unverified)).status, 401);
  const claimed = await begin(lab, post, "claimed@example.test");
  await registerUser(lab.center, "claimed");
  assert.equal((await post("email/verify", claimed)).status, 401);
  assert.ok(!(await device.session()));
  const switching = await begin(lab, post, "switching@example.test");
  await post("sign-in", { identifier: owner.email, password: owner.password });
  assert.equal((await post("email/verify", switching)).status, 400);
  assert.equal((await device.session())?.user.id, owner.id);
});

test("Email · enabled MFA remains required and recovery cannot bypass it", async (t) => {
  const lab = await memberLab(t);
  const owner = await registerUser(lab.center, "operator", { totp: true });
  const device = lab.client();
  const input = await begin(lab, device.post, owner.email);
  const challenge = await device.post("email/verify", input);
  assert.equal(challenge.status, 202);
  assert.ok(!(await device.session()));
  const ticket = new URL((await challenge.json()).location, memberOrigin).searchParams.get(
    "ticket",
  );
  const factor = { ticket, code: owner.totp?.generate() };
  assert.equal((await lab.client().post("complete-login", factor)).status, 401);
  assert.equal((await device.post("complete-login", factor)).status, 200);
  assert.equal((await device.session())?.user.id, owner.id);
});

for (const purpose of ["reader", "admin"] as const) {
  test(`Email · new account follows the provider's ${purpose} decision and keeps its identity`, async (t) => {
    const lab = await memberLab(t);
    const owner = await registerUser(lab.center, "owner");
    const app = await registerClient(lab.center, owner, purpose, "https://client.test");
    const rp = await relyingParty(`${memberOrigin}/api/auth`, app, inProcess(lab.center.handle));
    const client = agent(memberOrigin, lab.center.handle);
    const post: Post = (name, body) => client.request(base + name, body);
    const request = await rp.begin("login");
    const flow = (await client.visit(request.url)).searchParams.get("flow");
    const email = "new@example.test";
    assert.equal((await lab.client().post("email/start", { email, flow })).status, 403);
    const input = await begin(lab, post, email, { flow });
    assert.deepEqual(await (await post("email/verify", input)).json(), { signup: true });
    const result = await post("email/create", { ticket: input.ticket, username: "reader" });
    assert.equal(result.status, 200);
    const target = new URL((await result.json()).location, memberOrigin);
    const users = await lab.center.db.select().from(user).where(eq(user.email, email));
    assert.equal(users.length, 1);
    if (purpose === "admin") {
      assert.equal(target.searchParams.get("error"), "access_denied");
      assert.ok(!target.searchParams.has("code"));
      return;
    }
    assert.equal(target.pathname, "/consent");
    assert.equal(target.searchParams.get("flow"), flow);
    const callback = await client.submit(target, { action: "consent", accept: true });
    const { claims, profile } = await rp.redeem(callback, request.checks);
    assert.equal(claims.nonce, request.checks.expectedNonce);
    assert.equal(profile.email, email);
  });
}

test("Email · GitHub association requires existing mailbox proof and explicit confirmation", async (t) => {
  const lab = await memberLab(t);
  const owner = await registerUser(lab.center, "existing");
  const server = createAuthority(lab.pool, {
    ...lab.config,
    github: {
      async authorize(state) {
        return new URL(`https://github.com/login/oauth/authorize?state=${state}`);
      },
      async identify() {
        return { id: "1234", email: owner.email, login: "example" };
      },
    },
  });
  const client = agent(memberOrigin, server.handle);
  const post: Post = (name, body) => client.request(base + name, body);
  const start = await post("github/start", {});
  const state = new URL((await start.json()).location).searchParams.get("state");
  const callback = new URL(`${base}github/callback`, memberOrigin);
  callback.search = new URLSearchParams({
    state: state ?? "",
    code: password(),
    iss: "https://github.com/login/oauth",
  }).toString();
  const githubTicket = (await client.visit(callback)).searchParams.get("ticket");
  const input = await begin(lab, post, owner.email, { githubTicket });
  const next = await post("email/verify", input);
  const confirm = new URL((await next.json()).location, memberOrigin);
  assert.equal(confirm.searchParams.get("result"), "check");
  const links = () => server.db.select().from(account).where(eq(account.providerId, "github"));
  assert.equal((await links()).length, 0);
  assert.equal((await client.request("/api/v1/me/profile")).status, 401);
  const original = confirm.searchParams.get("ticket");
  const back = await post("github/back", { ticket: original });
  const returned = new URL((await back.json()).location, memberOrigin);
  assert.equal(returned.searchParams.get("result"), "unlinked");
  assert.equal((await post("github/associate", { ticket: original })).status, 400);
  const retry = returned.searchParams.get("ticket");
  assert.notEqual(retry, original);
  assert.equal((await post("github/associate", { ticket: retry })).status, 400);
  assert.equal((await links()).length, 0);
  const fresh = await begin(lab, post, owner.email, { githubTicket: retry });
  const verified = await post("email/verify", fresh);
  const ticket = new URL((await verified.json()).location, memberOrigin).searchParams.get("ticket");
  assert.ok((await post("github/associate", { ticket })).ok);
  assert.equal((await links())[0]?.userId, owner.id);
  assert.equal((await post("github/associate", { ticket })).status, 400);
});
