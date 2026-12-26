import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import test, { type TestContext } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { eq, like } from "drizzle-orm";
import * as oidc from "openid-client";
import { createAuthority } from "@/server/authority";
import { account, session, user, verification } from "@/server/db/auth-schema";
import { auditEvent, mailJob, principal } from "@/server/db/schema";
import { isPlaceholderEmail, placeholderEmail, usableIdentity } from "@/server/identity/address";
import { putProof } from "@/server/identity/common";
import type { GithubIdentity } from "@/server/identity/github";
import { registerClient, registerUser } from "./support/fixtures";
import { memberLab, memberOrigin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

const base = "/api/v1/identity/";
const handle = "lin.zhou";
async function setup(t: TestContext) {
  const lab = await memberLab(t);
  let profile: GithubIdentity = { id: "123", login: "lin-works" };
  const server = createAuthority(lab.pool, {
    ...lab.config,
    github: {
      async authorize(state) {
        const url = new URL("https://github.com/login/oauth/authorize");
        url.searchParams.set("state", state);
        return url;
      },
      async identify() {
        return profile;
      },
    },
  });
  function browser() {
    const client = agent(memberOrigin, server.handle);
    const post = (action: string, data: object = {}) => client.request(base + action, data);
    async function github(flow?: string) {
      const start = await post("github/start", { flow });
      assert.equal(start.status, 200);
      const url = new URL((await start.json()).location);
      const state = url.searchParams.get("state");
      assert.ok(state);
      const callback = new URL(`${base}github/callback`, memberOrigin);
      callback.search = new URLSearchParams({
        state,
        code: password(),
        iss: "https://github.com/login/oauth",
      }).toString();
      return client.visit(callback);
    }
    async function begin(flow?: string) {
      const issued = await github(flow);
      assert.equal(issued.searchParams.get("result"), "unlinked");
      const ticket = issued.searchParams.get("ticket");
      assert.match(ticket ?? "", /^[\w-]{24}$/);
      return ticket;
    }
    async function signup() {
      const ticket = await begin();
      const result = await post("github/signup", { ticket, username: handle });
      assert.equal(result.status, 200);
      assert.deepEqual(await result.json(), { location: "/account/overview" });
      return ticket;
    }
    return { ...client, post, github, begin, signup };
  }
  return {
    lab,
    browser,
    server,
    db: server.db,
    profile: (next: GithubIdentity) => {
      profile = next;
    },
  };
}

test("Passwordless · username-only signup ignores even an existing verified GitHub email and never sends to placeholders", async (t) => {
  const { lab, profile, server, browser, db } = await setup(t);
  const owner = await registerUser(server, "mail-owner");
  profile({ id: "100", login: "lin-works", email: owner.email });
  const client = browser();
  const ticket = await client.signup();
  assert.equal((await client.post("github/signup", { ticket, username: "replay" })).status, 400);
  const [created] = await db.select().from(user).where(eq(user.username, handle));
  assert.ok(created && created.id !== owner.id);
  assert.equal(created.emailVerified, false);
  assert.equal(created.email, placeholderEmail(created.id));
  assert.equal(await usableIdentity(db, created), true);
  assert.equal(await usableIdentity(db, { ...created, emailVerified: true }), false);
  assert.equal(await usableIdentity(db, { ...created, email: owner.email }), false);
  assert.equal(await usableIdentity(db, { ...created, email: placeholderEmail(owner.id) }), false);
  assert.equal(
    await usableIdentity(db, { ...created, id: owner.id, email: placeholderEmail(owner.id) }),
    false,
  );
  const links = await db.select().from(account).where(eq(account.userId, created.id));
  assert.deepEqual(
    links.map((link) => [link.providerId, link.accountId, link.password, link.accessToken]),
    [["github", "100", null, null]],
  );
  const detail = await client.request("/api/v1/me/profile");
  assert.equal(detail.status, 200);
  assert.doesNotMatch(await detail.text(), /\.invalid|mail-owner/);
  for (const email of [created.email, "other@another.INVALID"]) {
    assert.equal(isPlaceholderEmail(email), true);
    assert.equal((await client.post("change-email", { email })).status, 400);
    assert.equal((await client.post("sign-up", { email, username: "outside" })).status, 400);
    assert.equal((await client.post("forgot-password", { email })).status, 400);
    assert.equal(
      (await client.post("sign-in", { identifier: email, password: password() })).status,
      400,
    );
  }
  assert.equal((await client.post("github/unlink", { password: password() })).status, 403);
  assert.equal(
    (await client.post("change-password", { password: password(), newPassword: password() }))
      .status,
    403,
  );
  assert.equal((await db.select().from(mailJob)).length, 0);
  const audit = await db.select().from(auditEvent).where(eq(auditEvent.target, created.id));
  assert.deepEqual(audit.map((e) => e.action).sort(), ["account.register", "github.link", "login"]);
  assert.equal(audit.find((e) => e.action === "login")?.resource, "github");
  await server.disableAccount(created.id, true);
  assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
  assert.equal((await browser().github()).searchParams.get("result"), "failed");
  await server.disableAccount(created.id, false);
  assert.equal((await browser().github()).pathname, "/account/overview");
  await server.deliverMail();
  assert.equal(lab.inbox.length, 0);
});

test("Passwordless · handle conflicts can retry, a single subject cannot create duplicate accounts across tabs", async (t) => {
  const { server, browser, db } = await setup(t);
  const existing = await registerUser(server, "handle-owner");
  await db.update(user).set({ username: "taken" }).where(eq(user.id, existing.id));
  const first = browser(),
    second = browser();
  const ticket = await first.begin();
  const other = await second.begin();
  assert.equal((await second.post("github/signup", { ticket, username: handle })).status, 400);
  const collision = await first.post("github/signup", { ticket, username: "TaKen" });
  assert.equal(collision.status, 409);
  assert.equal((await collision.json()).code, "username_unavailable");
  const results = await Promise.all([
    first.post("github/signup", { ticket, username: handle }),
    second.post("github/signup", { ticket: other, username: "lin.other" }),
  ]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  assert.equal((await db.select().from(user)).length, 2);
  assert.equal((await db.select().from(principal)).length, 2);
  assert.equal(
    (await db.select().from(auditEvent).where(eq(auditEvent.action, "account.register"))).length,
    1,
  );
});

test("Passwordless · recently proven GitHub can set one password without email, losing the session and keeping the login anchor", async (t) => {
  const { browser, db, lab } = await setup(t);
  const current = browser(),
    other = browser();
  await current.signup();
  const newPassword = password();
  assert.equal((await current.post("change-password", { newPassword: "short" })).status, 400);

  assert.equal((await other.github()).pathname, "/account/overview");
  assert.equal((await current.post("change-password", { newPassword })).status, 403);
  assert.equal((await other.post("change-password", { newPassword })).status, 200);
  assert.equal((await db.select().from(session)).length, 0);
  assert.equal((await db.select().from(mailJob)).length, 0);
  const client = browser();
  const login = await client.post("sign-in", { identifier: handle, password: newPassword });
  assert.equal(login.status, 200);
  assert.equal((await client.post("github/unlink", { password: newPassword })).status, 403);
  assert.equal((await client.post("factor/start", { password: newPassword })).status, 403);
  assert.equal((await client.post("change-password", { newPassword: password() })).status, 403);
  const email = "lin@example.test";
  assert.equal((await client.post("change-email", { email, password: newPassword })).status, 202);
  assert.equal((await client.post("confirm-change", { token: await lab.deliver() })).status, 200);
  assert.equal(
    (await client.post("sign-in", { identifier: email, password: newPassword })).status,
    200,
  );
  assert.equal((await client.post("github/unlink", { password: newPassword })).status, 200);
  assert.equal((await db.select().from(account).where(eq(account.providerId, "github"))).length, 0);
  await lab.center.deliverMail();
  assert.ok(lab.inbox.every((m) => m.to === email));
});

test("Passwordless · password-first accounts require that password for email enrollment and cannot reset through an unverified address", async (t) => {
  const { browser, db, lab, server } = await setup(t);
  const client = browser();
  await client.signup();
  const phrase = password();
  assert.equal((await client.post("change-password", { newPassword: phrase })).status, 200);
  const [created] = await db.select().from(user).where(eq(user.username, handle));
  assert.ok(created && !created.emailVerified && isPlaceholderEmail(created.email));
  assert.equal((await client.post("forgot-password", { email: created.email })).status, 400);
  assert.equal(
    (await client.post("sign-in", { identifier: handle, password: phrase })).status,
    200,
  );
  const profile = await (await client.request("/api/v1/me/profile")).json();
  assert.equal(profile.password, true);
  assert.equal(profile.confirmed, false);
  assert.equal(profile.email, "");
  const email = "later@example.test";
  const untrusted = { email: "untrusted@example.test" };
  assert.equal((await client.post("change-email", untrusted)).status, 403);
  assert.equal(
    (await client.post("change-email", { ...untrusted, password: password() })).status,
    403,
  );
  assert.equal((await db.select().from(mailJob)).length, 0);
  assert.equal((await client.post("change-email", { email, password: phrase })).status, 202);
  assert.equal((await client.post("forgot-password", { email })).status, 202);
  const token = await lab.deliver();
  assert.deepEqual(
    lab.inbox.map((m) => [m.kind, m.to]),
    [["change", email]],
  );
  assert.equal((await client.post("reset-password", { token, password: password() })).status, 400);
  assert.equal((await client.post("confirm-change", { token })).status, 200);
  assert.equal((await db.select().from(session)).length, 0);
  assert.equal((await client.post("sign-in", { identifier: email, password: phrase })).status, 200);
  assert.equal((await client.post("forgot-password", { email })).status, 202);
  const reset = await lab.deliver();
  const next = password();
  assert.equal((await client.post("reset-password", { token: reset, password: next })).status, 200);
  assert.equal(
    (await client.post("sign-in", { identifier: handle, password: phrase })).status,
    401,
  );
  assert.equal((await client.post("sign-in", { identifier: handle, password: next })).status, 200);
  await server.deliverMail();
  assert.deepEqual(
    lab.inbox.map((m) => [m.kind, m.to]),
    [
      ["change", email],
      ["reset", email],
      ["password-changed", email],
    ],
  );
});

test("Passwordless · email proof is separate, expires sessions and cannot reset a password that does not exist", async (t) => {
  const { browser, db, lab } = await setup(t);
  const client = browser();
  await client.signup();
  const email = "verified@example.test";
  const sessionOnly = browser();
  for (const [key, value] of client.jar)
    if (key !== "__Host-seer.github-recent") sessionOnly.jar.set(key, value);
  assert.equal((await sessionOnly.request("/api/v1/me/sessions")).status, 200);
  assert.equal(
    (await sessionOnly.post("change-password", { newPassword: password() })).status,
    403,
  );
  await db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(like(verification.identifier, "seer.github-recent.%"));
  assert.equal((await client.post("change-email", { email })).status, 403);
  assert.equal((await client.post("passkey/register-options")).status, 403);
  assert.equal((await client.post("change-password", { newPassword: password() })).status, 403);
  assert.equal((await client.github()).pathname, "/account/overview");
  assert.equal((await client.post("change-email", { email })).status, 202);
  assert.equal((await client.post("change-password", { newPassword: password() })).status, 403);
  const token = await lab.deliver();
  assert.equal(lab.inbox.length, 1);
  assert.equal(lab.inbox[0]?.to, email);
  assert.equal((await client.post("confirm-change", { token })).status, 200);
  assert.equal((await client.post("confirm-change", { token })).status, 400);
  const [changed] = await db.select().from(user);
  assert.ok(changed?.emailVerified && changed.email === email);
  assert.equal((await db.select().from(session)).length, 0);
  assert.equal((await client.post("forgot-password", { email })).status, 202);
  await lab.center.deliverMail();
  assert.equal(lab.inbox.length, 1);
  // Even a pre-existing reset ticket with a matching version cannot create a credential.
  const [owner] = await db.select().from(principal).where(eq(principal.userId, changed.id));
  assert.ok(owner);
  const stale = await db.transaction((tx) =>
    putProof(
      tx,
      lab.config.secret,
      "reset",
      changed.id,
      { userId: changed.id, email, version: owner.securityVersion },
      60_000,
    ),
  );
  assert.equal(
    (await client.post("reset-password", { token: stale.token, password: password() })).status,
    400,
  );
  assert.equal(
    (await db.select().from(account).where(eq(account.providerId, "credential"))).length,
    0,
  );
  assert.equal((await client.github()).pathname, "/account/overview");
  assert.equal((await client.post("change-password", { newPassword: password() })).status, 200);
  await lab.center.deliverMail();
  assert.deepEqual(
    lab.inbox.map((m) => [m.kind, m.to]),
    [
      ["change", email],
      ["password-changed", email],
    ],
  );
});

test("Passwordless · first registration resumes the original OIDC request with nonce, state and PKCE, and expires with the flow", async (t) => {
  const { browser, db, server } = await setup(t);
  const registrar = await registerUser(server, "registrar");
  const reader = await registerClient(server, registrar, "reader", "https://reader.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, reader, inProcess(server.handle));
  const client = browser();
  const expired = await rp.begin("login");
  const stale = await client.visit(expired.url);
  const flow = stale.searchParams.get("flow");
  assert.ok(flow);
  const staleTicket = await client.begin(flow);
  await client.submit(stale, { action: "cancel" });
  const refused = await client.post("github/signup", { ticket: staleTicket, username: handle });
  assert.equal(refused.status, 403);
  assert.equal((await db.select().from(user)).length, 1);
  const original = await rp.begin("login");
  const login = await client.visit(original.url);
  const id = login.searchParams.get("flow");
  assert.ok(id);
  const ticket = await client.begin(id);
  const created = await client.post("github/signup", { ticket, username: handle });
  assert.equal(created.status, 200);
  const consent = new URL((await created.json()).location, memberOrigin);
  assert.equal(consent.pathname, "/consent");
  assert.equal(consent.searchParams.get("flow"), id);
  const callback = await client.submit(consent, { action: "consent", accept: true });
  assert.equal(callback.searchParams.get("state"), original.checks.expectedState);
  const tokens = await oidc.authorizationCodeGrant(rp.config, callback, original.checks);
  const [member] = await db.select().from(user).where(eq(user.username, handle));
  assert.equal(tokens.claims()?.sub, member?.id);
  assert.equal(tokens.claims()?.nonce, original.checks.expectedNonce);
  assert.ok(member);
  const profile = await oidc.fetchUserInfo(rp.config, tokens.access_token, member.id);
  assert.equal(profile.sub, member.id);
  for (const claims of [profile, tokens.claims()]) {
    assert.ok(claims && !("email" in claims) && !("email_verified" in claims));
    assert.doesNotMatch(JSON.stringify(claims), /\.invalid/);
  }
  assert.equal((await client.post("github/signup", { ticket, username: "duplicate" })).status, 400);
});

// A disposable, local UV-capable authenticator exercises the actual plugin,
// including its registration challenge, signature verification and counter.
function authenticator() {
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const credential = randomBytes(32);
  const id = credential.toString("base64url");
  const common = { id, rawId: id, type: "public-key", clientExtensionResults: {} };
  const hash = (bytes: Buffer | string) => createHash("sha256").update(bytes).digest();
  const rp = hash(new URL(memberOrigin).hostname);
  const data = (type: string, challenge: string) =>
    Buffer.from(JSON.stringify({ type, challenge, origin: memberOrigin, crossOrigin: false }));
  function register(challenge: string) {
    const key = isoCBOR.encode(
      new Map<number, number | Uint8Array>([
        [1, 2],
        [3, -7],
        [-1, 1],
        [-2, Buffer.from(jwk.x ?? "", "base64url")],
        [-3, Buffer.from(jwk.y ?? "", "base64url")],
      ]),
    );
    const authData = Buffer.concat([
      rp,
      Buffer.from([0x45, 0, 0, 0, 0]),
      Buffer.alloc(16),
      Buffer.from([0, credential.length]),
      credential,
      key,
    ]);
    const attestation = isoCBOR.encode(
      new Map<string, string | Uint8Array | Map<string, string>>([
        ["fmt", "none"],
        ["attStmt", new Map()],
        ["authData", authData],
      ]),
    );
    return {
      ...common,
      response: {
        attestationObject: Buffer.from(attestation).toString("base64url"),
        clientDataJSON: data("webauthn.create", challenge).toString("base64url"),
        transports: ["internal"],
      },
    };
  }
  function authenticate(challenge: string) {
    const clientData = data("webauthn.get", challenge);
    const authData = Buffer.concat([rp, Buffer.from([0x05, 0, 0, 0, 1])]);
    const signature = sign("sha256", Buffer.concat([authData, hash(clientData)]), privateKey);
    return {
      ...common,
      response: {
        authenticatorData: authData.toString("base64url"),
        clientDataJSON: clientData.toString("base64url"),
        signature: signature.toString("base64url"),
      },
    };
  }
  return { register, authenticate };
}

test("Passwordless · register and use a real WebAuthn credential without email or password, with no placeholder in options", async (t) => {
  const { browser, db } = await setup(t);
  const client = browser();
  await client.signup();
  const key = authenticator();
  const start = await client.post("passkey/register-options", { name: "Device" });
  assert.equal(start.status, 200);
  const { id, options } = await start.json();
  assert.doesNotMatch(JSON.stringify(options), /\.invalid/);
  assert.equal(options.user.name, handle);
  assert.equal(options.user.displayName, handle);
  const registration = await client.post("passkey/register", {
    id,
    response: key.register(options.challenge),
  });
  assert.equal(registration.status, 201);
  assert.equal((await db.select().from(mailJob)).length, 0);
  assert.equal((await client.post("change-password", { newPassword: password() })).status, 403);
  const second = browser();
  const assertion = await (await second.post("passkey/login-options")).json();
  const signed = await second.post("passkey/login", {
    id: assertion.id,
    response: key.authenticate(assertion.options.challenge),
  });
  assert.equal(signed.status, 200);
  assert.equal((await signed.json()).location, "/account/overview");
  assert.equal((await db.select().from(session)).length, 2);
  assert.equal((await second.post("change-password", { newPassword: password() })).status, 403);
  const logins = await db.select().from(auditEvent).where(eq(auditEvent.action, "login"));
  assert.deepEqual(logins.map((event) => event.resource).sort(), ["github", "passkey"]);
});

test("Passwordless · registration rechecks GitHub proof at completion and permits password reauthentication on an older device", async (t) => {
  const { browser, db, lab } = await setup(t);
  const client = browser();
  await client.signup();
  const key = authenticator();
  const first = await (await client.post("passkey/register-options")).json();
  await db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(like(verification.identifier, "seer.github-recent.%"));
  const finish = { id: first.id, response: key.register(first.options.challenge) };
  assert.equal((await client.post("passkey/register", finish)).status, 403);
  assert.equal((await client.post("passkey/register", finish)).status, 400);
  assert.equal((await client.github()).pathname, "/account/overview");
  const phrase = password();
  assert.equal((await client.post("change-password", { newPassword: phrase })).status, 200);
  assert.equal(
    (await client.post("sign-in", { identifier: handle, password: phrase })).status,
    200,
  );
  await lab.pool.query(`UPDATE "session" SET created_at=now()-interval '2 days'`);
  const [existing] = await db.select().from(session);
  assert.ok(existing);
  const start = await client.post("passkey/register-options", { password: phrase });
  assert.equal(start.status, 200);
  const { id, options } = await start.json();
  assert.doesNotMatch(JSON.stringify(options), /\.invalid/);
  assert.equal(
    (await client.post("passkey/register", { id, response: key.register(options.challenge) }))
      .status,
    201,
  );
  assert.deepEqual(
    (await db.select().from(session)).map((row) => row.id),
    [existing.id],
  );
  assert.equal((await db.select().from(mailJob)).length, 0);
});

test("Passwordless · only the initiating device can cancel an email change, including occupied addresses", async (t) => {
  const { lab, browser, db, server } = await setup(t);
  const existing = await registerUser(server, "occupied");
  const current = browser();
  await current.signup();
  const email = "first@example.test";
  assert.equal((await current.post("change-email", { email })).status, 202);
  const token = await lab.deliver();
  const other = browser();
  assert.equal((await other.github()).pathname, "/account/overview");
  const cookie = "__Host-seer.change";
  const marker = current.jar.get(cookie);
  assert.ok(marker);
  other.jar.set(cookie, marker);
  assert.equal((await other.post("cancel-change")).status, 403);
  assert.equal((await current.post("cancel-change")).status, 200);
  assert.equal((await current.post("cancel-change")).status, 403);
  assert.equal((await current.post("confirm-change", { token })).status, 400);
  assert.equal((await current.request("/api/v1/me/sessions")).status, 200);
  assert.equal((await current.request("/api/v1/me/profile")).status, 200);
  const profile = await (await current.request("/api/v1/me/profile")).json();
  assert.equal(profile.changing, false);
  assert.equal(profile.confirmed, false);
  for (const address of [existing.email, "queued@example.test"]) {
    assert.equal((await current.github()).pathname, "/account/overview");
    assert.equal((await current.post("change-email", { email: address })).status, 202);
    assert.equal((await current.post("cancel-change")).status, 200);
  }
  await server.deliverMail();
  assert.equal(lab.inbox.length, 1);
  assert.equal(
    (await db.select().from(auditEvent).where(eq(auditEvent.action, "email.cancel"))).length,
    3,
  );
});

test("GitHub join · a verified WebAuthn assertion grants only a confirmation screen", async (t) => {
  const { browser, server, db } = await setup(t);
  const owner = await registerUser(server, "key-owner");
  const device = browser();
  assert.equal(
    (await device.post("sign-in", { identifier: owner.email, password: owner.password })).status,
    200,
  );
  const key = authenticator();
  const { id, options } = await (
    await device.post("passkey/register-options", { password: owner.password })
  ).json();
  assert.equal(
    (await device.post("passkey/register", { id, response: key.register(options.challenge) }))
      .status,
    201,
  );
  const client = browser();
  const githubTicket = await client.begin();
  assert.equal(
    (await client.post("passkey/login-options", { flow: "x".repeat(24), githubTicket })).status,
    400,
  );
  const assertion = await (await client.post("passkey/login-options", { githubTicket })).json();
  const checked = await client.post("passkey/login", {
    id: assertion.id,
    response: key.authenticate(assertion.options.challenge),
  });
  assert.equal(checked.status, 200);
  const location = new URL((await checked.json()).location, memberOrigin);
  assert.equal(location.searchParams.get("result"), "check");
  assert.equal((await client.request("/api/v1/me/sessions")).status, 403);
  assert.equal((await db.select().from(account).where(eq(account.providerId, "github"))).length, 0);
  const confirm = await client.post("github/associate", {
    ticket: location.searchParams.get("ticket"),
  });
  assert.equal(confirm.status, 200);
  assert.equal((await client.request("/api/v1/me/sessions")).status, 200);
  const [github] = await db.select().from(account).where(eq(account.providerId, "github"));
  assert.equal(github?.userId, owner.id);
  const logins = await db.select().from(auditEvent).where(eq(auditEvent.action, "login"));
  assert.deepEqual(logins.map((event) => event.resource).sort(), ["passkey", "password"]);
});
