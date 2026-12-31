import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import dns from "node:dns";
import { EventEmitter } from "node:events";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { Readable } from "node:stream";
import { type TestContext, test } from "node:test";
import { exportJWK, generateKeyPair, type JWTPayload, SignJWT } from "jose";
import { connections, validAuthorization, validateCallback } from "@/server/identity/providers";
import { providerSettings } from "@/server/identity/providers/config";
import { digest } from "@/server/provider/request";

const origin = "https://authority.example.test";
const googleIssuer = "https://accounts.google.com";
const issuer = "https://login.example.test/tenant";
const campus = { id: "campus", adapter: "oidc", credentials: "CAMPUS", issuer, label: "Campus" };
const metadata = {
  issuer,
  authorization_endpoint: `${issuer}/authorize`,
  token_endpoint: `${issuer}/token`,
  jwks_uri: `${issuer}/keys`,
  response_types_supported: ["code"],
  code_challenge_methods_supported: ["S256"],
  id_token_signing_alg_values_supported: ["RS256"],
  authorization_response_iss_parameter_supported: true,
};
const opaque = () => randomBytes(32).toString("base64url");
const state = opaque();
const nonce = opaque();
const verifier = opaque();
const code = opaque();
const clientId = "blog";
const secret = opaque();
const google = { GOOGLE_CLIENT_ID: clientId, GOOGLE_CLIENT_SECRET: secret };
const custom = {
  SEER_CONNECTIONS: JSON.stringify([campus]),
  CAMPUS_CLIENT_ID: clientId,
  CAMPUS_CLIENT_SECRET: secret,
};
function setup(values: Record<string, string>) {
  const [connection] = providerSettings({ NODE_ENV: "test", ...values }, origin).connections;
  assert.ok(connection?.provider);
  return { connection, provider: connection.provider };
}

type Options = {
  method: string;
  headers: Record<string, string>;
  lookup: LookupFunction;
  signal: AbortSignal;
};
function transport(t: TestContext) {
  const calls: { endpoint: string; options: Options; form: URLSearchParams }[] = [];
  const replies: { body: unknown; status?: number }[] = [];
  t.mock.method(
    https,
    "request",
    (endpoint: string, options: Options, respond: (r: Readable) => void) => {
      const req = new EventEmitter();
      return Object.assign(req, {
        end(body?: string) {
          calls.push({ endpoint, options, form: new URLSearchParams(body) });
          const reply = replies.shift();
          if (!reply) throw new Error("Unexpected HTTP call");
          respond(
            Object.assign(Readable.from([Buffer.from(JSON.stringify(reply.body))]), {
              statusCode: reply.status ?? 200,
            }),
          );
        },
      });
    },
  );
  return { calls, replies };
}

async function signer(iss: string) {
  const { publicKey, privateKey } = await generateKeyPair("RS256");
  const keys = { keys: [{ ...(await exportJWK(publicKey)), kid: "signing" }] };
  async function token(overrides: JWTPayload = {}) {
    const now = Math.floor(Date.now() / 1000);
    const payload = {
      iss,
      sub: "subject-1",
      aud: clientId,
      nonce,
      iat: now,
      exp: now + 300,
      email: "Blog@Example.test",
      email_verified: true,
      ...overrides,
    };
    return new SignJWT(payload)
      .setProtectedHeader({ alg: "RS256", kid: "signing" })
      .sign(privateKey);
  }
  return { keys, token };
}

test("GitHub stays compatible and accepts only the original callback fields and destination", async () => {
  const settings = providerSettings(
    { NODE_ENV: "test", GITHUB_CLIENT_ID: clientId, GITHUB_CLIENT_SECRET: secret },
    origin,
  );
  const [entry] = connections({ github: settings.github });
  assert.ok(entry?.provider);
  assert.equal(connections(settings).length, 1);
  assert.equal(entry.providerId, "github");
  const url = await entry.provider.authorize(state, verifier, nonce);
  assert.equal(entry.provider, settings.github);
  assert.ok(validAuthorization(entry, url));
  url.username = "user";
  assert.equal(validAuthorization(entry, url), false);
  const iss = "https://github.com/login/oauth";
  const check = (fields: Record<string, string>) =>
    validateCallback(entry, new URLSearchParams(fields));
  assert.deepEqual(check({ state, iss, code }), { state, code });
  assert.deepEqual(
    check({ state, iss, error: "access_denied", error_uri: "uri", error_description: "reason" }),
    { state, error: "access_denied" },
  );
  const malformed: Record<string, string>[] = [
    { state, code },
    { state, iss, code, scope: "extra" },
    { state, iss, code, error: "error" },
    { state, iss, code: "a".repeat(513) },
    { state, iss: "https://github.com", code },
  ];
  for (const fields of malformed) assert.equal(check(fields), undefined);
});

function googleTransport(t: TestContext) {
  const calls: Request[] = [];
  const replies: { body: unknown; status?: number }[] = [];
  t.mock.method(globalThis, "fetch", (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected fetch");
    return Response.json(reply.body, { status: reply.status ?? 200 });
  });
  return { calls, replies };
}

test("Google authorization binds S256, state, nonce and the exact callback, with bounded response extras", async (t) => {
  const { calls } = googleTransport(t);
  const { connection, provider } = setup(google);
  const url = await provider.authorize(state, verifier, nonce);
  assert.equal(connection.providerId, `oidc:${digest(googleIssuer)}`);
  assert.ok(validAuthorization(connection, url));
  assert.equal(url.origin + url.pathname, "https://accounts.google.com/o/oauth2/v2/auth");
  assert.deepEqual(Object.fromEntries(url.searchParams), {
    state,
    nonce,
    client_id: clientId,
    response_type: "code",
    scope: "openid email",
    redirect_uri: `${origin}/api/v1/identity/google/callback`,
    code_challenge_method: "S256",
    code_challenge: digest(verifier),
  });
  for (const invalid of [
    "https://accounts.google.com/o/oauth2/v2/auth/other",
    `${url.href}#next`,
    "https://other.example.test/authorize",
  ])
    assert.equal(validAuthorization(connection, new URL(invalid)), false);
  for (const [s, v, n] of [
    ["", verifier, nonce],
    [state, "short", nonce],
    [state, verifier, ""],
  ] as const) {
    await assert.rejects(provider.authorize(s, v, n));
    await assert.rejects(provider.identify(s, v, n));
  }
  const callback = (query: URLSearchParams) => validateCallback(connection, query);
  const params = new URLSearchParams({
    state,
    code,
    iss: googleIssuer,
    scope: "openid email",
    authuser: "0",
    prompt: "none",
    hd: "example.test",
  });
  assert.deepEqual(callback(params), { state, code });
  assert.deepEqual(callback(new URLSearchParams({ state, error: "access_denied" })), {
    state,
    error: "access_denied",
  });
  for (const [key, value] of Object.entries({
    iss: issuer,
    code: " ",
    state: "short",
    next: "/next",
    error: "oops",
    scope: "x".repeat(2049),
  })) {
    const bad = new URLSearchParams(params);
    bad.set(key, value);
    assert.equal(callback(bad), undefined);
  }
  params.append("authuser", "1");
  assert.equal(callback(params), undefined);
  assert.equal(calls.length, 0);
});

test("Google verifies ID tokens against pinned keys and only returns a verified, usable email", async (t) => {
  const { calls, replies } = googleTransport(t);
  const { provider } = setup(google);
  const { keys, token } = await signer(googleIssuer);
  replies.push({ body: { id_token: await token() } }, { body: keys });
  assert.deepEqual(await provider.identify(code, verifier, nonce), {
    id: "subject-1",
    email: "blog@example.test",
  });
  assert.deepEqual(
    calls.map(({ url }) => url),
    ["https://oauth2.googleapis.com/token", "https://www.googleapis.com/oauth2/v3/certs"],
  );
  assert.ok(calls[0]);
  assert.deepEqual(Object.fromEntries(new URLSearchParams(await calls[0].text())), {
    grant_type: "authorization_code",
    client_id: clientId,
    client_secret: secret,
    code,
    code_verifier: verifier,
    redirect_uri: `${origin}/api/v1/identity/google/callback`,
  });
  for (const claims of [
    { email_verified: false },
    { email_verified: "true" },
    { email: "x@github.seer.invalid" },
    { email: "bad", iss: "accounts.google.com" },
  ]) {
    replies.push({ body: { id_token: await token(claims) } });
    assert.deepEqual(await provider.identify(code, verifier, nonce), { id: "subject-1" });
  }
  assert.ok(
    calls.every(
      (req) =>
        req.signal instanceof AbortSignal && req.redirect === "error" && req.cache === "no-store",
    ),
  );
});

test("invalid signatures, issuer, audience, party, freshness, nonce and subject fail without leaking exchange details", async (t) => {
  const { replies } = googleTransport(t);
  const { provider } = setup(google);
  const { keys, token } = await signer(googleIssuer);
  const forged = await signer(googleIssuer);
  const reject = () =>
    assert.rejects(provider.identify(code, verifier, nonce), {
      message: "OIDC authentication failed",
    });
  replies.push({ body: { id_token: await forged.token() } }, { body: keys });
  await reject();
  const now = Math.floor(Date.now() / 1000);
  for (const claims of [
    { iss: issuer },
    { aud: "other" },
    { aud: [clientId, "other"] },
    { aud: [clientId, "other"], azp: clientId },
    { azp: "other" },
    { nonce: undefined },
    { nonce: opaque() },
    { exp: undefined },
    { exp: now - 1 },
    { iat: undefined },
    { iat: now + 300 },
    { iat: now - 600 },
    { sub: "" },
    { sub: "x\n" },
    { sub: "a".repeat(256) },
  ]) {
    replies.push({ body: { id_token: await token(claims) } });
    await reject();
  }
  replies.push(
    { body: { id_token: await token(), error: secret } },
    { body: { access_token: secret } },
    { body: { error: secret }, status: 302 },
  );
  await reject();
  await reject();
  await reject();
});

test("a custom issuer uses exact discovery, client_secret_basic, per-connection redirect and signed subject", async (t) => {
  const { calls, replies } = transport(t);
  const { connection, provider } = setup(custom);
  const { keys, token } = await signer(issuer);
  assert.equal(connection.providerId, `oidc:${digest(issuer)}`);
  assert.equal(validAuthorization(connection, new URL(metadata.authorization_endpoint)), false);
  replies.push({ body: metadata }, { body: { id_token: await token() } }, { body: keys });
  const url = await provider.authorize(state, verifier, nonce);
  assert.ok(validAuthorization(connection, url));
  assert.equal(validAuthorization(connection, new URL(`${issuer}/other`)), false);
  assert.equal(url.searchParams.get("redirect_uri"), `${origin}/api/v1/identity/campus/callback`);
  assert.equal(validateCallback(connection, new URLSearchParams({ state, code })), undefined);
  assert.deepEqual(
    validateCallback(
      connection,
      new URLSearchParams({ state, code, iss: issuer, session_state: opaque() }),
    ),
    { state, code },
  );
  assert.deepEqual(await provider.identify(code, verifier, nonce), {
    id: "subject-1",
    email: "blog@example.test",
  });
  assert.deepEqual(
    calls.map(({ endpoint }) => endpoint),
    [`${issuer}/.well-known/openid-configuration`, metadata.token_endpoint, metadata.jwks_uri],
  );
  const exchange = calls[1];
  assert.ok(exchange);
  assert.equal(
    exchange.options.headers.authorization,
    `Basic ${Buffer.from(`${clientId}:${secret}`).toString("base64")}`,
  );
  assert.equal(exchange.form.has("client_secret"), false);
  assert.equal(exchange.form.get("code_verifier"), verifier);
  assert.equal(exchange.form.get("redirect_uri"), url.searchParams.get("redirect_uri"));
});

test("custom discovery refuses redirects, oversized documents, unsafe endpoints and unsupported OIDC metadata", async (t) => {
  const { calls, replies } = transport(t);
  const { provider } = setup(custom);
  replies.push({ body: metadata, status: 302 }, { body: "x".repeat(262144) });
  for (const fields of [
    { issuer: `${issuer}/` },
    { authorization_endpoint: `${issuer}/start#skip` },
    { token_endpoint: "https://other.example.test/token" },
    { token_endpoint: `${issuer}/token?x=1` },
    { jwks_uri: "http://127.0.0.1/keys" },
    { jwks_uri: "https://user@login.example.test/keys" },
    { id_token_signing_alg_values_supported: ["HS256"] },
    { token_endpoint_auth_methods_supported: ["none"] },
    { response_types_supported: ["token"] },
    { code_challenge_methods_supported: ["plain"] },
  ])
    replies.push({ body: { ...metadata, ...fields } });
  const count = replies.length;
  for (let index = 0; index < count; index++)
    await assert.rejects(provider.authorize(state, verifier, nonce), {
      message: "OIDC authorization failed",
    });
  assert.equal(calls.length, count);
  assert.ok(
    calls.every(
      (c) => c.options.method === "GET" && !c.options.headers.authorization && !c.form.size,
    ),
  );
});

test("the actual socket lookup rejects private, mixed, mapped and loopback addresses", async (t) => {
  const { calls, replies } = transport(t);
  const { provider } = setup(custom);
  replies.push({ body: metadata });
  await provider.authorize(state, verifier, nonce);
  assert.ok(calls[0]);
  const { lookup } = calls[0].options;
  let addresses: dns.LookupAddress[] = [];
  t.mock.method(
    dns,
    "lookup",
    (_host: string, _options: unknown, done: (error: null, addrs: dns.LookupAddress[]) => void) =>
      done(null, addresses),
  );
  const resolve = (all: boolean) =>
    new Promise((accept, reject) =>
      lookup("login.example.test", { all }, (error, result) =>
        error ? reject(error) : accept(result),
      ),
    );
  for (const address of [
    "10.0.0.1",
    "127.0.0.1",
    "169.254.169.254",
    "192.168.1.1",
    "::1",
    "::ffff:127.0.0.1",
    "fc00::1",
    "fe80::1",
    "2002:7f00::1",
  ]) {
    addresses = [
      { address: "8.8.8.8", family: 4 },
      { address, family: address.includes(":") ? 6 : 4 },
    ];
    await assert.rejects(resolve(true));
  }
  addresses = [{ address: "8.8.8.8", family: 4 }];
  assert.deepEqual(await resolve(true), addresses);
  assert.equal(await resolve(false), "8.8.8.8");
});
