import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { betterAuth } from "better-auth";
import { createAuthEndpoint } from "better-auth/api";
import { handleOAuthUserInfo } from "better-auth/oauth2";
import { errors, exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { verifyIdentity } from "@/server/access/admission";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

test("V03 · fixed-clock identity validation rejects wrong issuer, audience, signature, algorithm, time and missing fields", async () => {
  const now = new Date("2030-01-01T00:00:00Z");
  const t = now.getTime() / 1000;
  const issuer = "https://id.example.test/api/auth";
  const client = "client";
  const pair = await generateKeyPair("RS256");
  const other = await generateKeyPair("RS256");
  const keys = { keys: [{ ...(await exportJWK(pair.publicKey)), alg: "RS256", kid: "lab" }] };
  const claims = {
    iss: issuer,
    aud: client,
    sub: "person",
    nonce: "nonce",
    sid: "center",
    iat: t,
    exp: t + 300,
  };
  const sign = (fields: JWTPayload, alg = "RS256", key = pair.privateKey) =>
    new SignJWT(fields).setProtectedHeader({ alg, kid: "lab" }).sign(key);
  async function accept(token: string, at = now) {
    try {
      return Boolean(await verifyIdentity(token, keys, issuer, client, at));
    } catch (error) {
      if (error instanceof errors.JOSEError) return false;
      throw error;
    }
  }
  const good = await sign(claims);
  assert.equal(await accept(good), true);
  assert.equal(await accept(good, new Date(now.getTime() + 299_999)), true);
  assert.equal(await accept(good, new Date(now.getTime() + 300_000)), false);
  for (const fields of [
    { iss: `${issuer}/` },
    { aud: "other" },
    { aud: [client, "other"] },
    { azp: "other" },
    { sub: "" },
    { exp: t },
    { iat: t - 301 },
    { iat: t + 1 },
    { nbf: t + 1 },
    { sid: "" },
    { nonce: "" },
  ])
    assert.equal(await accept(await sign({ ...claims, ...fields })), false);
  for (const key of ["sub", "iat", "exp", "sid", "nonce", "aud", "iss"]) {
    const altered: JWTPayload = { ...claims };
    delete altered[key];
    assert.equal(await accept(await sign(altered)), false, key);
  }
  assert.equal(await accept(await sign(claims, "RS256", other.privateKey)), false);
  const unsupported = await generateKeyPair("ES256");
  assert.equal(await accept(await sign(claims, "ES256", unsupported.privateKey)), false);
});

test("P0 · a synthetic, verified third-party identity cannot take an existing email", async (t) => {
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  await migrateDatabase(fixture.pool);
  const server = createAuthority(fixture.pool, {
    origin: "https://link.test",
    secret: randomBytes(32).toString("hex"),
  });
  const existing = await registerUser(server, "original");
  // An isolated server-only plugin invokes Better Auth's post-provider
  // account resolver. There is no upstream network, HTTP route or GitHub key.
  const resolver = betterAuth({
    ...server.auth.options,
    plugins: [
      {
        id: "test-account-resolution",
        endpoints: {
          attemptLink: createAuthEndpoint("/test/resolve", { method: "POST" }, async (ctx) => {
            const result = await handleOAuthUserInfo(ctx, {
              userInfo: {
                id: "external-person",
                name: "Example",
                email: existing.email,
                emailVerified: true,
              },
              account: { providerId: "synthetic", accountId: "external-person" },
              isTrustedProvider: true,
            });
            return { linked: !!result.data, error: result.error };
          }),
        },
      },
    ],
  });
  const outcome = await resolver.api.attemptLink({});
  assert.deepEqual(outcome, { linked: false, error: "account not linked" });
  const rows = await fixture.pool.query("SELECT provider_id FROM account WHERE user_id=$1", [
    existing.id,
  ]);
  assert.deepEqual(rows.rows, [{ provider_id: "credential" }]);
  assert.equal((await fixture.pool.query('SELECT id FROM "user"')).rowCount, 1);
  assert.equal((await fixture.pool.query('SELECT id FROM "session"')).rowCount, 1);
});
