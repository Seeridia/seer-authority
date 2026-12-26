import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import { eq } from "drizzle-orm";
import type { CustomFetch } from "openid-client";
import { catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { account, user } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { principal } from "@/server/db/schema";
import { placeholderEmail } from "@/server/identity/address";
import type { Method } from "../adapters/blog/protocol";
import { createSeerAdapter } from "../adapters/blog/server";
import { type Client, deployLabClients, registerClient, registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { agent, inProcess } from "./support/protocol";

const site = "https://blog.test";

const internal = "https://service.test",
  origin = "https://issuer.test",
  issuer = `${origin}/api/auth`;
let database: Awaited<ReturnType<typeof testDatabase>>;
after(async () => database?.close());
let server: ReturnType<typeof createAuthority>;
let client: Client;
before(async () => {
  database = await testDatabase();
  await migrateDatabase(database.pool);
  server = createAuthority(database.pool, {
    origin,
    serviceOrigin: internal,
    github: {
      async authorize(state) {
        const provider = new URL("https://github.com/login/oauth/authorize");
        provider.searchParams.set("state", state);
        return provider;
      },
      async identify() {
        return { id: "8517", login: "orbit-8517" };
      },
    },
    secret: randomBytes(32).toString("hex"),
    catalog: catalog(JSON.stringify({ blog: [`${site}/callback`] })),
  });
  const registrar = await registerUser(server, "blog-registrar");
  client = await registerClient(server, registrar, "reader", site);
  assert.equal(client.scope, "openid profile email");
  await deployLabClients(server, { blog: client });
});
async function setup(label: string, transport?: CustomFetch) {
  const owner = await registerUser(server, label);
  const options = {
    origin: site,
    issuer,
    clientId: client.id,
    clientSecret: client.secret,
    serviceOrigin: internal,
    serviceKey: client.service,
    transport: transport ?? inProcess(server.handle),
    destinations: { article: "/", discussion: "/discussion" },
  };
  const adapter = await createSeerAdapter(options);
  const handle = async (req: Request) =>
    (await adapter.handle(req)) ?? new Response(null, { status: 404 });
  const reader = agent(site, handle);
  const center = agent(origin, server.handle);
  async function begin(method: Method = "seer", mode: "popup" | "page" = "popup") {
    const res = await reader.request("/embed/start", { method, mode, target: "discussion" });
    assert.equal(res.status, 200);
    assert.match(
      res.headers.get("set-cookie") ?? "",
      /^__Host-.+; Secure; HttpOnly; Path=\/; SameSite=Lax/,
    );
    const body = await res.json();
    const url = new URL(body.authorize);
    const params = url.searchParams;
    assert.equal(url.origin + url.pathname, `${issuer}/oauth2/authorize`);
    assert.equal(params.get("redirect_uri"), client.callback);
    assert.equal(params.get("scope"), "openid profile");
    assert.equal(params.get("code_challenge_method"), "S256");
    for (const key of ["nonce", "state", "code_challenge"])
      assert.match(params.get(key) ?? "", /^[\w-]{43}$/);
    assert.ok(!body.authorize.includes(client.secret) && !body.authorize.includes(client.service));
    const ticket = { attempt: body.attempt };
    return {
      url,
      ticket,
      finish: () => reader.request("/embed/finish", ticket),
      cancel: () => reader.request("/embed/cancel", ticket),
    };
  }
  async function consent(url: URL) {
    const signIn = await center.visit(url);
    const next =
      signIn.pathname === "/sign-in"
        ? await center.submit(signIn, {
            action: "login",
            email: owner.email,
            password: owner.password,
          })
        : signIn;
    assert.equal(next.pathname, "/consent");
    return center.submit(next, { action: "consent", accept: true });
  }
  return { owner, client, center, reader, begin, consent, handle, options };
}

test("Embed · real PKCE, browser binding, one-time result, online check and local logout", async () => {
  const { reader, begin, consent, owner, handle } = await setup("blog-basic");
  const first = await begin();
  const callback = await consent(first.url);
  for (const path of ["/embed/session", "/embed/logout"])
    assert.equal((await reader.request(path, first.ticket)).status, 400);
  assert.equal((await agent(site, handle).request(callback)).status, 403);
  const unknown = new URL(callback);
  unknown.searchParams.set("state", randomBytes(32).toString("base64url"));
  assert.equal((await reader.request(unknown)).status, 403);
  assert.equal((await reader.request(callback, {})).status, 405);
  const otherPath = new URL(callback);
  otherPath.pathname = "/alternate";
  assert.equal((await reader.request(otherPath)).status, 404);
  const duplicate = new URL(callback);
  duplicate.searchParams.append("state", callback.searchParams.get("state") ?? "");
  assert.equal((await reader.request(duplicate)).status, 403);
  assert.equal((await reader.visit(callback)).pathname, "/embed/complete");
  assert.equal((await reader.request(callback)).status, 403);
  assert.equal((await (await reader.request("/embed/session", {})).json()).profile, null);
  const response = await first.finish();
  const info = await response.json();
  assert.equal(info.status, "signed-in");
  assert.match(
    response.headers.get("set-cookie") ?? "",
    /__Host-seer.site=[\w-]{43}; Secure; HttpOnly; Path=\/; SameSite=Lax/,
  );
  assert.deepEqual(Object.keys(info.profile).sort(), ["key", "name", "username"]);
  assert.equal(info.profile.name, owner.name);
  assert.doesNotMatch(JSON.stringify(info), /@|token|acc_|session|secret/);
  assert.equal((await first.finish()).status, 410);
  const old = new Map(reader.jar);
  const logout = await reader.request("/embed/logout", {});
  assert.equal(logout.status, 200);
  assert.equal(reader.jar.size, 0);
  for (const [key, value] of old) reader.jar.set(key, value);
  assert.deepEqual(await (await reader.request("/embed/session", {})).json(), {
    expired: true,
    profile: null,
  });
});

test("Embed · username-only reader, current page return, revocation and no email disclosure", async () => {
  const { center, reader, begin, consent } = await setup("blog-nomail");
  const person = await registerUser(server, "blog-github");
  await server.db
    .update(user)
    .set({
      email: placeholderEmail(person.id),
      emailVerified: false,
      username: "chen.xi",
      name: "陈曦",
    })
    .where(eq(user.id, person.id));
  await server.db
    .update(account)
    .set({ providerId: "github", accountId: "83264", password: null })
    .where(eq(account.userId, person.id));
  for (const pair of person.cookie.split("; "))
    center.jar.set(pair.slice(0, pair.indexOf("=")), pair.slice(pair.indexOf("=") + 1));
  const start = await begin("seer", "page");
  const page = await reader.visit(await consent(start.url));
  assert.match(page.href, /^https:\/\/blog\.test\/discussion#seer-result=[\w-]{43}$/);
  const info = await (await start.finish()).json();
  assert.equal(info.status, "signed-in");
  assert.equal(info.profile.username, "chen.xi");
  assert.equal(info.profile.name, "陈曦");
  assert.doesNotMatch(JSON.stringify(info), /email|invalid|@/);
  await server.db.update(principal).set({ disabled: true }).where(eq(principal.userId, person.id));
  assert.deepEqual(await (await reader.request("/embed/session", {})).json(), {
    expired: true,
    profile: null,
  });
});

test("Embed · cancel at center or site, reject stale responses, wrong issuer and parameter pollution", async () => {
  const { reader, begin, center } = await setup("blog-cancel");
  const current = await begin("seer", "page");
  const denied = await center.submit(await center.visit(current.url), { action: "cancel" });
  assert.equal((await reader.visit(denied)).pathname, "/discussion");
  assert.equal((await (await current.finish()).json()).status, "denied");
  for (const change of ["wrong", "missing", "duplicate", "both"]) {
    const job = await begin();
    const bad = new URL(denied);
    bad.searchParams.set("state", job.url.searchParams.get("state") ?? "");
    if (change === "wrong") bad.searchParams.set("iss", site);
    if (change === "missing") bad.searchParams.delete("iss");
    if (change === "duplicate") bad.searchParams.append("iss", issuer);
    if (change === "both") bad.searchParams.set("code", "bogus");
    await reader.visit(bad);
    assert.equal((await (await job.finish()).json()).status, "failed");
  }
  const job = await begin("switch");
  assert.equal(job.url.searchParams.get("prompt"), "select_account");
  const late = await center.submit(await center.visit(job.url), { action: "cancel" });
  assert.equal((await (await job.cancel()).json()).status, "cancelled");
  assert.equal((await reader.request(late)).status, 403);
  assert.equal((await job.finish()).status, 410);
});

test("Embed · trusted origins, explicit methods, allowlisted destinations, and bounded attempts", async (t) => {
  const { reader, begin, handle, options } = await setup("blog-origin");
  const payload = { method: "seer", mode: "page", target: "article" };
  for (const headers of [
    { origin },
    { origin: site, "sec-fetch-site": "cross-site" },
    { origin: site, host: "elsewhere.test" },
    { origin: site, "content-type": "text/plain" },
  ] as Record<string, string>[]) {
    const req = new Request(`${site}/embed/start`, {
      method: "POST",
      headers: { "content-type": "application/json", ...headers },
      body: JSON.stringify(payload),
    });
    assert.equal((await handle(req)).status, 403);
  }
  assert.equal(
    (await reader.request("/embed/start", { ...payload, target: "//other.test/" })).status,
    400,
  );
  assert.equal(
    (await reader.request("/embed/start", { ...payload, callback: `${site}/other` })).status,
    400,
  );
  for (const article of [
    "//other.test/",
    "/callback",
    "/embed/start",
    "/nested/../",
    "/discussion?next=/",
    "/article#hash",
  ])
    await assert.rejects(createSeerAdapter({ ...options, destinations: { article } }));
  assert.equal(
    (await reader.request("/embed/start", { ...payload, target: "a".repeat(17000) })).status,
    403,
  );
  assert.equal(
    (await reader.request("/embed/start", { ...payload, prompt: "none", method: "github" })).status,
    400,
  );
  for (const method of ["github", "passkey", "password"] as const) {
    const job = await begin(method);
    assert.equal(
      method === "password"
        ? job.url.searchParams.get("prompt")
        : job.url.searchParams.get("seer_method"),
      method === "password" ? "login" : method,
    );
    if (method !== "password") assert.equal(job.url.searchParams.has("prompt"), false);
    await job.cancel();
  }
  t.mock.timers.enable({ apis: ["Date"], now: Date.now() });
  const job = await begin("switch", "page");
  t.mock.timers.tick(601_000);
  const late = new URL(client.callback);
  late.searchParams.set("state", job.url.searchParams.get("state") ?? "");
  late.searchParams.set("error", "access_denied");
  late.searchParams.set("iss", issuer);
  assert.equal((await reader.visit(late)).pathname, "/discussion");
  assert.deepEqual(await (await job.finish()).json(), { status: "expired", method: "switch" });
  assert.equal(reader.jar.size, 0);
});

test("Embed · a valid signature for a different nonce cannot start a site session", async () => {
  const { reader, begin, consent } = await setup("blog-nonce");
  const job = await begin();
  job.url.searchParams.set("nonce", randomUUID());
  const callback = await consent(job.url);
  await reader.visit(callback);
  assert.equal((await (await job.finish()).json()).status, "failed");
  assert.equal(reader.jar.size, 0);
});

test("Embed · first GitHub authorization creates a username-only account and resumes the Blog request", async () => {
  const { center, reader, begin } = await setup("blog-first");
  const job = await begin("github");
  const login = await center.visit(job.url);
  const flow = login.searchParams.get("flow");
  assert.ok(flow);
  const start = await center.request("/api/v1/identity/github/start", { flow });
  assert.equal(start.status, 200);
  const state = new URL((await start.json()).location).searchParams.get("state");
  assert.ok(state);
  const callback = new URL("/api/v1/identity/github/callback", origin);
  callback.search = new URLSearchParams({
    state,
    code: randomUUID(),
    iss: "https://github.com/login/oauth",
  }).toString();
  const pending = await center.visit(callback);
  const ticket = pending.searchParams.get("ticket");
  assert.ok(ticket);
  const created = await center.request("/api/v1/identity/github/signup", {
    ticket,
    username: "orbitreader",
  });
  assert.equal(created.status, 200);
  const consent = new URL((await created.json()).location, origin);
  assert.equal(consent.pathname, "/consent");
  assert.equal(consent.searchParams.get("flow"), flow);
  const returned = await center.submit(consent, { action: "consent", accept: true });
  assert.equal(returned.searchParams.get("state"), job.url.searchParams.get("state"));
  await reader.visit(returned);
  const info = await (await job.finish()).json();
  assert.equal(info.status, "signed-in");
  assert.equal(info.profile.username, "orbitreader");
  assert.doesNotMatch(JSON.stringify(info), /email|\.invalid|@/);
});

test("Embed · cancelling during admission discards and releases the late grant", async () => {
  const send = inProcess(server.handle);
  let cancel: () => Promise<Response>;
  let cancellation: number | undefined;
  let released: Promise<Response> | undefined;
  const { reader, begin, consent } = await setup("blog-race", async (url, init) => {
    if (url === `${internal}/internal/v1/access/release`) {
      released = send(url, init);
      return released;
    }
    const answer = await send(url, init);
    if (url === `${internal}/internal/v1/access/exchange`) cancellation = (await cancel()).status;
    return answer;
  });
  const job = await begin();
  cancel = job.cancel;
  await reader.visit(await consent(job.url));
  assert.equal(cancellation, 200);
  assert.equal((await released)?.status, 204);
  assert.equal((await job.finish()).status, 410);
  assert.equal(reader.jar.size, 0);
});

test("Embed · private admission outage never returns stale identity or leaks a credential", async () => {
  const send = inProcess(server.handle);
  let offline = false;
  const { owner, reader, begin, consent } = await setup("blog-outage", async (url, init) => {
    if (offline && url === `${internal}/internal/v1/access/check`)
      return new Response("upstream unavailable", { status: 503 });
    return send(url, init);
  });
  const job = await begin();
  await reader.visit(await consent(job.url));
  assert.equal((await (await job.finish()).json()).status, "signed-in");
  offline = true;
  const failed = await reader.request("/embed/session", {});
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: "unavailable" });
  offline = false;
  assert.equal(
    (await (await reader.request("/embed/session", {})).json()).profile.name,
    owner.name,
  );
  await reader.request("/embed/logout", {});
});
