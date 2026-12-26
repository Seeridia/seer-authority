import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { type TestContext, test } from "node:test";
import { generateCodeChallenge } from "better-auth/oauth2";
import { githubFromEnv } from "@/server/identity/github";

const opaque = () => randomBytes(32).toString("base64url");
const origin = "https://authority.test";
const redirectURI = `${origin}/api/v1/identity/github/callback`;
const baseEnv = { NODE_ENV: "test" } as const;
const env = { ...baseEnv, GITHUB_CLIENT_ID: opaque(), GITHUB_CLIENT_SECRET: opaque() };
const verifier = opaque();
const code = opaque();
const email = `${opaque()}@example.test`;
const verified = { email, primary: true, verified: true };
const profile = () => Response.json({ id: 42, login: opaque(), email, email_verified: true });
const grant = (value = opaque()) => Response.json({ access_token: value, token_type: "bearer" });

function setup(t: TestContext) {
  const calls: Request[] = [];
  const replies: (Response | Error | (() => Promise<Response>))[] = [];
  // Never delegate to the native transport, including on unexpected requests.
  t.mock.method(globalThis, "fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push(new Request(input, init));
    const reply = replies.shift();
    if (!reply) throw new Error("Unexpected request");
    if (reply instanceof Error) throw reply;
    return typeof reply === "function" ? reply() : reply;
  });
  const provider = githubFromEnv(env, origin);
  assert.ok(provider);
  return { provider, calls, replies };
}

test("V08 · GitHub requires both settings and a canonical HTTPS origin", (t) => {
  const { calls } = setup(t);
  for (const config of [
    {},
    { GITHUB_CLIENT_ID: opaque() },
    { GITHUB_CLIENT_SECRET: opaque() },
    { ...env, GITHUB_CLIENT_SECRET: " " },
  ]) {
    assert.equal(githubFromEnv({ ...baseEnv, ...config }, origin), undefined);
  }
  for (const invalid of [
    "http://authority.test",
    `${origin}/other`,
    `${origin}?next=x`,
    "https://",
  ]) {
    assert.throws(() => githubFromEnv(env, invalid));
  }
  assert.equal(calls.length, 0);
});

test("V08 · GitHub authorization requests only email access and binds state and S256", async (t) => {
  const { provider, calls } = setup(t);
  const state = `${opaque()}&scope=repo`;
  const url = await provider.authorize(state, verifier);
  assert.ok(url.origin + url.pathname === "https://github.com/login/oauth/authorize");
  assert.ok(!url.username && !url.password && !url.hash);
  const params = url.searchParams;
  assert.deepEqual([...params.keys()].sort(), [
    "client_id",
    "code_challenge",
    "code_challenge_method",
    "redirect_uri",
    "response_type",
    "scope",
    "state",
  ]);
  assert.ok(params.get("client_id") === env.GITHUB_CLIENT_ID);
  assert.ok(params.get("state") === state);
  assert.ok(params.get("redirect_uri") === redirectURI);
  assert.equal(params.get("scope"), "user:email");
  assert.equal(params.get("response_type"), "code");
  assert.equal(params.get("code_challenge_method"), "S256");
  assert.ok(params.get("code_challenge") === (await generateCodeChallenge(verifier)));
  assert.equal(calls.length, 0);
});

test("V08 · GitHub cannot silently omit PKCE or exchange an empty code", async (t) => {
  const { provider, calls } = setup(t);
  for (const invalid of ["", verifier.slice(1), verifier.repeat(3), `${verifier}=`]) {
    await assert.rejects(provider.authorize(opaque(), invalid));
    await assert.rejects(provider.identify(code, invalid));
  }
  await assert.rejects(provider.authorize("", verifier));
  await assert.rejects(provider.identify("", verifier));
  assert.equal(calls.length, 0);
});

test("V08 · GitHub uses a bounded exchange, fixed destinations and only the proven primary email", async (t) => {
  const { provider, calls, replies } = setup(t);
  const controller = new AbortController();
  const deadlines: number[] = [];
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    deadlines.push(ms);
    return controller.signal;
  });
  const value = opaque();
  const primary = `${opaque()}@example.test`;
  replies.push(
    grant(value),
    profile(),
    Response.json([
      { ...verified, primary: false },
      { ...verified, email: primary, visibility: "private" },
    ]),
  );
  const identity = await provider.identify(code, verifier);
  assert.deepEqual(Object.keys(identity).sort(), ["email", "id"]);
  assert.equal(identity.id, "42");
  assert.ok(identity.email === primary);
  assert.equal(calls.length, 3);
  const [exchange, user, emails] = calls;
  assert.ok(exchange && user && emails);
  assert.ok(exchange.url === "https://github.com/login/oauth/access_token");
  assert.equal(exchange.method, "POST");
  assert.ok(exchange.headers.get("accept") === "application/json");
  assert.match(exchange.headers.get("content-type") ?? "", /^application\/x-www-form-urlencoded/);
  const form = new URLSearchParams(await exchange.text());
  assert.ok(form.get("client_id") === env.GITHUB_CLIENT_ID);
  assert.ok(form.get("client_secret") === env.GITHUB_CLIENT_SECRET);
  assert.ok(form.get("code") === code);
  assert.ok(form.get("code_verifier") === verifier);
  assert.ok(form.get("redirect_uri") === redirectURI);
  assert.ok(user.url === "https://api.github.com/user");
  assert.ok(emails.url === "https://api.github.com/user/emails");
  for (const request of [user, emails]) {
    assert.equal(request.method, "GET");
    assert.ok(request.headers.get("authorization") === `Bearer ${value}`);
    assert.ok(request.headers.has("user-agent"));
  }
  assert.ok(deadlines.length > 0 && deadlines.every((ms) => ms > 0 && ms <= 10000));
  controller.abort();
  for (const request of calls) {
    assert.equal(request.redirect, "error");
    assert.equal(request.cache, "no-store");
    assert.ok(request.signal.aborted);
  }
});

test("V08 · overlapping GitHub sign-ins keep each email lookup bound to its own subject", async (t) => {
  const { provider, replies, calls } = setup(t);
  const first = opaque();
  const second = opaque();
  const started = Promise.withResolvers<void>();
  const paused = Promise.withResolvers<Response>();
  replies.push(
    grant(first),
    () => {
      started.resolve();
      return paused.promise;
    },
    grant(second),
    Response.json({ id: 71 }),
    Response.json([]),
    Response.json([verified]),
  );
  const pending = provider.identify(code, verifier);
  await started.promise;
  const other = await provider.identify(opaque(), opaque());
  paused.resolve(profile());
  const result = await pending;
  assert.ok(other.id === "71" && !("email" in other));
  assert.ok(result.id === "42" && result.email === email);
  assert.equal(calls.length, 6);
  assert.ok(calls[4]?.headers.get("authorization") === `Bearer ${second}`);
  assert.ok(calls[5]?.headers.get("authorization") === `Bearer ${first}`);
});

test("V08 · missing or ambiguous proof never promotes a profile or secondary email", async (t) => {
  const { provider, replies, calls } = setup(t);
  for (const response of [
    Response.json([]),
    Response.json([{ ...verified, primary: false }]),
    Response.json([
      { ...verified, verified: false },
      { ...verified, primary: false },
    ]),
    Response.json([{ ...verified, verified: "true" }]),
    Response.json([{ ...verified, primary: 1 }]),
    Response.json([{ ...verified, email: "invalid" }]),
    Response.json([{ ...verified, email: "account@github.seer.invalid" }]),
    Response.json([verified, { ...verified, email: `${opaque()}@example.test` }]),
    Response.json(verified),
    new Response("invalid"),
    new Response(null, { status: 403 }),
    new Response(null, { status: 302 }),
    new DOMException(opaque(), "TimeoutError"),
  ]) {
    const value = opaque();
    replies.push(grant(value), profile(), response);
    const identity = await provider.identify(opaque(), opaque());
    assert.deepEqual(Object.keys(identity), ["id"]);
    assert.equal(identity.id, "42");
    assert.ok(calls.at(-1)?.headers.get("authorization") === `Bearer ${value}`);
    assert.equal(replies.length, 0);
  }
});

test("V08 · exchange and subject errors stop without leaking upstream details or retrying", async (t) => {
  const { provider, replies, calls } = setup(t);
  let logs = 0;
  for (const method of ["error", "warn", "log", "info", "debug"] as const) {
    t.mock.method(console, method, () => {
      logs++;
    });
  }
  const marker = opaque();
  for (const failure of [
    [new Error(marker)],
    [new Response(marker, { status: 502 })],
    [new Response(null, { status: 307 })],
    [Response.json({ error: marker, access_token: opaque(), token_type: "bearer" })],
    [Response.json({ error_description: marker })],
    [grant("")],
    [grant(`${opaque()}\n${marker}`)],
    [Response.json({ access_token: opaque(), token_type: "unexpected" })],
    [grant(), new DOMException(marker, "TimeoutError")],
    [grant(), new Response(marker, { status: 401 })],
    [grant(), new Response(marker)],
    [grant(), Response.json({ login: marker })],
    ...[0, -1, 1.5, "42", Number.MAX_SAFE_INTEGER + 1].map((id) => [
      grant(),
      Response.json({ id }),
    ]),
  ]) {
    const count = calls.length;
    replies.push(...failure);
    await assert.rejects(
      provider.identify(opaque(), opaque()),
      (error: unknown) => error instanceof Error && !error.message.includes(marker) && !error.cause,
    );
    assert.equal(calls.length - count, failure.length);
    assert.equal(replies.length, 0);
  }
  assert.equal(logs, 0);
});

test("GitHub profile · only the public handle and stable ID survive when email is unavailable", async (t) => {
  const { provider, replies } = setup(t);
  replies.push(
    grant(),
    Response.json({ id: 81, login: "lin-works", email, avatar_url: "https://example.test/photo" }),
    Response.json([]),
  );
  assert.deepEqual(await provider.identify(code, verifier), { id: "81", login: "lin-works" });
});
