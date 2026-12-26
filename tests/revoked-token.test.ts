import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { published } from "@/server/access/rules";
import { accessChange } from "@/server/admin/access";
import type { Acting } from "@/server/admin/session";
import { oauthAccessToken } from "@/server/db/auth-schema";
import { pending } from "@/server/db/schema";
import { digest } from "@/server/provider/request";
import { issuer, origin, postAccess, readerCode, server, userInfo } from "./support/authority";
import { registerClient, registerUser } from "./support/fixtures";
import { agent, inProcess, relyingParty } from "./support/protocol";

test("Enforcing MFA revokes only the Reader token issued without proof in the same session", async () => {
  const owner = await registerUser(server, "token-owner");
  const user = await registerUser(server, "token-reader", { totp: true });
  assert.ok(user.totp);
  const client = await registerClient(server, owner, "reader", "https://token-reader.test");
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const first = await rp.begin();
  const challenge = await browser.submit(await browser.visit(first.url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const consent = await browser.submit(challenge, { action: "totp", code: user.totp.generate() });
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const verified = await rp.redeem(callback, first.checks);
  const second = await rp.begin();
  const silent = await rp.redeem(await browser.visit(second.url), second.checks);
  assert.equal(verified.claims.sid, silent.claims.sid);

  await server.db.transaction(async (tx) => {
    const { book } = await published(tx);
    const binding = book.apps.find((app) => app.clientId === client.id);
    assert.ok(binding);
    binding.mfa = true;
    const ctx = {
      tx,
      app: { settings: { catalog: server.catalog } },
      userId: owner.id,
      requestId: "publish-mfa",
    } as Acting;
    const plan = await accessChange(ctx, { book, testVersion: 1 }, false);
    assert.ok(!(plan instanceof Response));
    assert.equal((await plan.perform("publish-mfa")).status, 200);
  });

  const flows = await server.db.select().from(pending).where(eq(pending.clientId, client.id));
  const proved = flows.find((flow) => flow.nonceHash === digest(first.checks.expectedNonce));
  const unproved = flows.find((flow) => flow.nonceHash === digest(second.checks.expectedNonce));
  assert.ok(proved?.verifiedAt);
  assert.equal(proved.state, "redeemed");
  assert.equal(unproved?.verifiedAt, null);
  assert.equal(unproved?.state, "revoked");
  assert.equal((await userInfo(verified.tokens.access_token)).status, 200);
  assert.equal((await userInfo(silent.tokens.access_token)).status, 401);
  const switched = silent.tokens.access_token.replace(`~${unproved.id}`, `~${proved.id}`);
  assert.ok(switched !== silent.tokens.access_token);
  assert.equal((await userInfo(switched)).status, 401);
  assert.equal(
    (await postAccess("exchange", client.service, { idToken: silent.tokens.id_token })).status,
    403,
  );
});

test("Revoking one admitted transaction keeps another Reader token for the same session usable", async () => {
  const { client, browser, rp, callback, start } = await readerCode("token-admitted");
  const first = await rp.redeem(callback, start.checks);
  const second = await rp.begin();
  const other = await rp.redeem(await browser.visit(second.url), second.checks);
  assert.equal(first.claims.sid, other.claims.sid);
  const exchange = await postAccess("exchange", client.service, { idToken: first.tokens.id_token });
  assert.equal(exchange.status, 201);
  const { accessId } = await exchange.json();
  assert.equal((await userInfo(first.tokens.access_token)).status, 200);
  await server.db
    .update(pending)
    .set({ state: "revoked" })
    .where(eq(pending.nonceHash, digest(start.checks.expectedNonce)));
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  assert.equal((await userInfo(other.tokens.access_token)).status, 200);
  assert.equal((await userInfo(first.tokens.access_token)).status, 401);
});

test("UserInfo rejects a provider-valid legacy token without a transaction binding", async () => {
  const { rp, callback, start } = await readerCode("token-legacy");
  const { tokens } = await rp.redeem(callback, start.checks);
  const legacy = randomBytes(24).toString("base64url");
  const rows = await server.db
    .update(oauthAccessToken)
    .set({ token: digest(legacy) })
    .where(eq(oauthAccessToken.token, digest(tokens.access_token)))
    .returning({ id: oauthAccessToken.id });
  assert.equal(rows.length, 1);
  assert.equal((await userInfo(legacy)).status, 401);
});
