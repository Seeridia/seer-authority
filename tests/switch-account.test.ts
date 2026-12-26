import assert from "node:assert/strict";
import { createHash, generateKeyPairSync, randomBytes, sign } from "node:crypto";
import test, { type TestContext } from "node:test";
import { isoCBOR } from "@simplewebauthn/server/helpers";
import { eq } from "drizzle-orm";
import { fetchUserInfo } from "openid-client";
import { passkey } from "@/server/db/auth-schema";
import { pending } from "@/server/db/schema";
import { registerClient, registerUser } from "./support/fixtures";
import { memberLab, memberOrigin } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

const allow = { action: "consent", accept: true };
const identity = "/api/v1/identity/";
const sessionCookie = "__Secure-seer.session_token";
const password = ({ email, password }: { email: string; password: string }) => ({
  action: "login",
  email,
  password,
});

async function start(t: TestContext, mfa = false) {
  const { center, inbox } = await memberLab(t);
  const first = await registerUser(center, "original");
  const next = await registerUser(center, "other", { totp: mfa });
  const client = await registerClient(center, first, "reader", "https://switch.example.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, client, inProcess(center.handle));
  const browser = agent(memberOrigin, center.handle);
  const original = await rp.begin();
  const consent = await browser.submit(await browser.visit(original.url), password(first));
  const { tokens } = await rp.redeem(await browser.submit(consent, allow), original.checks);
  const otherTab = await browser.visit((await rp.begin("consent")).url);
  const parallel = agent(memberOrigin, center.handle);
  for (const [name, value] of browser.jar) parallel.jar.set(name, value);

  const { url, checks } = await rp.begin("select_account");
  const old = await browser.visit(url);
  const login = await browser.submit(old, { action: "switch" });
  const flow = login.searchParams.get("flow");
  assert.ok(flow && flow !== old.searchParams.get("flow"));
  const transaction = async () => {
    const [row] = await center.db.select().from(pending).where(eq(pending.id, flow));
    assert.ok(row);
    return row;
  };
  const reserved = await transaction();
  assert.equal(reserved.state, "selecting");
  assert.equal(reserved.userId, first.id);
  async function finish(step: URL) {
    const bound = await transaction();
    assert.equal(bound.state, "verified");
    assert.equal(step.pathname, "/consent");
    assert.equal(step.searchParams.get("flow"), flow);
    assert.equal(bound.userId, next.id);
    assert.notEqual(bound.sessionId, reserved.sessionId);
    assert.equal(bound.nonceHash, reserved.nonceHash);
    assert.equal(bound.requestHash, reserved.requestHash);
    assert.deepEqual(bound.expiresAt, reserved.expiresAt);
    const returned = await browser.submit(step, allow);
    assert.equal((await rp.redeem(returned, checks)).claims.sub, next.id);
    assert.equal((await browser.request("/api/v1/interaction", { flow, ...allow })).status, 403);
    assert.equal((await fetchUserInfo(rp.config, tokens.access_token, first.id)).sub, first.id);
    assert.ok((await parallel.submit(otherTab, allow)).searchParams.has("code"));
  }
  return { center, browser, parallel, flow, login, next, inbox, transaction, finish };
}

test("Switch · email proof rebinds only the selected request and is single-use", async (t) => {
  const { center, browser, flow, next, inbox, finish } = await start(t);
  const sent = await browser.request(`${identity}email/start`, { email: next.email, flow });
  assert.equal(sent.status, 202);
  await center.deliverMail();
  const mail = inbox.find((item) => item.kind === "verify" && item.to === next.email);
  assert.ok(mail && "code" in mail);
  const proof = { ticket: (await sent.json()).ticket, code: mail.code };
  const verify = () => browser.request(`${identity}email/verify`, proof);
  const results = await Promise.all([verify(), verify()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 400]);
  const success = results.find((r) => r.ok);
  assert.ok(success);
  await finish(new URL((await success.json()).location, memberOrigin));
});

test("Switch · WebAuthn verifies a fresh assertion before rebinding", async (t) => {
  const { center, browser, flow, next, finish } = await start(t);
  const { privateKey, publicKey } = generateKeyPairSync("ec", { namedCurve: "prime256v1" });
  const jwk = publicKey.export({ format: "jwk" });
  const key = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, Buffer.from(jwk.x ?? "", "base64url")],
      [-3, Buffer.from(jwk.y ?? "", "base64url")],
    ]),
  );
  const id = randomBytes(32).toString("base64url");
  await center.db.insert(passkey).values({
    userId: next.id,
    id,
    credentialID: id,
    publicKey: Buffer.from(key).toString("base64"),
    deviceType: "singleDevice",
    backedUp: false,
    counter: 0,
  });
  const options = await browser.request(`${identity}passkey/login-options`, { flow });
  assert.equal(options.status, 200);
  const ceremony = await options.json();
  const hash = (data: Buffer | string) => createHash("sha256").update(data).digest();
  const client = Buffer.from(
    JSON.stringify({
      type: "webauthn.get",
      challenge: ceremony.options.challenge,
      origin: memberOrigin,
      crossOrigin: false,
    }),
  );
  const auth = Buffer.concat([hash(new URL(memberOrigin).hostname), Buffer.from([5, 0, 0, 0, 1])]);
  const result = await browser.request(`${identity}passkey/login`, {
    id: ceremony.id,
    response: {
      id,
      rawId: id,
      type: "public-key",
      clientExtensionResults: {},
      response: {
        authenticatorData: auth.toString("base64url"),
        clientDataJSON: client.toString("base64url"),
        signature: sign("sha256", Buffer.concat([auth, hash(client)]), privateKey).toString(
          "base64url",
        ),
      },
    },
  });
  assert.equal(result.status, 200);
  await finish(new URL((await result.json()).location, memberOrigin));
});

test("Switch · native MFA keeps the original session until the new account proves TOTP", async (t) => {
  const { browser, login, next, transaction, finish } = await start(t, true);
  const original = browser.jar.get(sessionCookie);
  assert.ok(original && next.totp);
  const challenge = await browser.submit(login, password(next));
  assert.equal(challenge.pathname, "/challenge");
  assert.equal((await transaction()).state, "selecting");
  assert.ok(browser.jar.get(sessionCookie) === original);
  const consent = await browser.submit(challenge, { action: "totp", code: next.totp.generate() });
  await finish(consent);
});

test("Switch · password login leaves the previous grant and other tab intact", async (t) => {
  const { browser, login, next, finish } = await start(t);
  await finish(await browser.submit(login, password(next)));
});

test("Switch · a native challenge cannot replace a different browser session", async (t) => {
  const { browser, center, flow, login, next, transaction } = await start(t, true);
  const challenge = await browser.submit(login, password(next));
  assert.equal(challenge.pathname, "/challenge");
  assert.ok(next.totp);
  const other = agent(memberOrigin, center.handle);
  const member = await registerUser(center, "third");
  const signed = await other.request(`${identity}sign-in`, {
    identifier: member.email,
    password: member.password,
  });
  assert.equal(signed.status, 200);
  const replacement = other.jar.get(sessionCookie);
  assert.ok(replacement);
  browser.jar.set(sessionCookie, replacement);
  const result = await browser.request("/api/v1/interaction", {
    flow,
    action: "totp",
    code: next.totp.generate(),
  });
  assert.equal(result.status, 403);
  assert.ok(browser.jar.get(sessionCookie) === replacement);
  assert.equal((await transaction()).state, "selecting");
});

test("Switch · explicit sign-out still revokes the reservation and blocks rebinding", async (t) => {
  const { browser, parallel, flow, next, transaction } = await start(t);
  assert.ok((await parallel.request("/api/auth/sign-out", {})).ok);
  assert.equal((await transaction()).state, "revoked");
  const result = await browser.request("/api/v1/interaction", { flow, ...password(next) });
  assert.equal(result.status, 403);
  assert.equal((await transaction()).state, "revoked");
});
