import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { issuer, origin, readerCode, server } from "./support/authority";
import {
  deployLabClients,
  registerClient,
  registerUser,
  requestWithoutNonce,
} from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { agent, inProcess, relyingParty } from "./support/protocol";

test("V01 · a signed-in reader still cannot register clients or mint unrelated JWTs", async () => {
  const person = await registerUser(server, "account");
  const client = await registerClient(server, person, "reader", "https://reader.test");
  assert.ok(client.id && client.secret);
  for (const path of [
    "/token",
    "/oauth2/create-client",
    "/admin/oauth2/create-client",
    "/oauth2/register",
    "/admin/oauth2/resources",
    "/sign-up/email",
  ]) {
    const response = await server.handle(
      new Request(issuer + path, {
        method: path === "/token" ? "GET" : "POST",
        headers: { origin, cookie: person.cookie, "content-type": "application/json" },
      }),
    );
    assert.equal(response.status, 404, path);
  }
});

test("V01 · only code + S256 are advertised and the issuer publishes RS256 keys", async () => {
  const response = await server.handle(new Request(`${issuer}/.well-known/openid-configuration`));
  assert.equal(response.status, 200);
  const discovery = await response.json();
  assert.equal(discovery.issuer, issuer);
  assert.equal(discovery.authorization_endpoint, `${issuer}/oauth2/authorize`);
  assert.equal(discovery.token_endpoint, `${issuer}/oauth2/token`);
  assert.deepEqual(discovery.grant_types_supported, ["authorization_code"]);
  assert.deepEqual(discovery.response_types_supported, ["code"]);
  assert.deepEqual(discovery.code_challenge_methods_supported, ["S256"]);
  assert.deepEqual(discovery.id_token_signing_alg_values_supported, ["RS256"]);
  assert.equal(discovery.scopes_supported.includes("offline_access"), false);
  assert.equal(discovery.registration_endpoint, undefined);
  assert.equal(discovery.jwks_uri, `${issuer}/jwks`);
  const jwks = await server.handle(new Request(discovery.jwks_uri));
  assert.equal(jwks.status, 200);
  const { keys } = await jwks.json();
  assert.ok(keys.length > 0);
  assert.equal(keys[0].kty, "RSA");
  assert.equal(keys[0].d, undefined);
  assert.equal(jwks.headers.get("set-auth-jwt"), null);
});

test("V01 · every discovery path advertises only mounted endpoints and supported inputs", async () => {
  for (const path of [
    "/.well-known/oauth-authorization-server/api/auth",
    "/api/auth/.well-known/oauth-authorization-server",
    "/api/auth/.well-known/openid-configuration",
  ]) {
    const result = await server.handle(new Request(origin + path));
    assert.equal(result.status, 200, path);
    const doc = await result.json();
    assert.equal(doc.issuer, issuer);
    const oidc = path.endsWith("openid-configuration");
    const endpoints = Object.keys(doc)
      .filter((name) => name.endsWith("_endpoint"))
      .sort();
    assert.deepEqual(endpoints, [
      "authorization_endpoint",
      "token_endpoint",
      ...(oidc ? ["userinfo_endpoint"] : []),
    ]);
    assert.deepEqual(doc.token_endpoint_auth_methods_supported, ["client_secret_basic"]);
    assert.equal(doc.dpop_signing_alg_values_supported, undefined);
    if (oidc) {
      assert.equal(doc.claims_parameter_supported, false);
      assert.deepEqual(doc.prompt_values_supported, ["login", "consent", "none", "select_account"]);
    }
  }
});

test("V03 · the token endpoint accepts only one form value per field and Basic authentication", async () => {
  const url = `${issuer}/oauth2/token`;
  const make = (body: BodyInit, auth?: string) =>
    server.handle(
      new Request(url, {
        method: "POST",
        headers: auth ? { authorization: auth } : {},
        body,
      }),
    );
  const form = new URLSearchParams({
    grant_type: "authorization_code",
    code: "sample",
    code_verifier: "a".repeat(43),
    redirect_uri: "https://client.test/callback",
  });
  assert.equal((await make(form)).status, 401);
  const basic = `Basic ${Buffer.from("test:invalid").toString("base64")}`;
  assert.equal((await make(JSON.stringify({}), basic)).status, 400);
  form.append("code", "duplicate");
  const response = await make(form, basic);
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_request");
  assert.ok(response.headers.get("cache-control")?.includes("no-store"));
});

test("V02 · login, consent, one real code, signed ID Token and UserInfo", async () => {
  const person = await registerUser(server, "reader");
  const app = await registerClient(server, person, "reader", "https://reader.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const login = await browser.visit(url);
  assert.equal(login.pathname, "/sign-in");
  assert.deepEqual([...login.searchParams.keys()], ["flow"]);
  const consent = await browser.submit(login, {
    action: "login",
    email: person.email,
    password: person.password,
  });
  assert.equal(consent.pathname, "/consent");
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const { claims, profile, tokens } = await rp.redeem(callback, checks);
  assert.equal(profile.email_verified, true);
  assert.equal(profile.email, person.email);
  assert.equal(claims.sub, person.id);
  assert.ok(claims.sid);
  assert.equal(tokens.refresh_token, undefined);
  await assert.rejects(rp.redeem(callback, checks));
});

test("Optional profile · sign-in succeeds without name, username or picture", async () => {
  const person = await registerUser(server, "minimal");
  const app = await registerClient(server, person, "reader", "https://minimal.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const login = await browser.visit(url);
  assert.equal(login.pathname, "/sign-in");
  assert.deepEqual([...login.searchParams.keys()], ["flow"]);
  const consent = await browser.submit(login, {
    action: "login",
    email: person.email,
    password: person.password,
  });
  assert.equal(consent.pathname, "/consent");
  const callback = await browser.submit(consent, {
    action: "consent",
    accept: true,
    shareProfile: false,
  });
  const { claims, profile, tokens } = await rp.redeem(callback, checks);
  assert.ok(!tokens.scope?.split(" ").includes("profile"));
  for (const result of [profile, claims]) {
    assert.equal(result.name, undefined);
    assert.equal(result.preferred_username, undefined);
    assert.equal(result.picture, undefined);
  }
  assert.equal(profile.email_verified, true);
  assert.equal(profile.email, person.email);
  assert.equal(claims.sub, person.id);
  assert.ok(claims.sid);
  assert.equal(tokens.refresh_token, undefined);
  await assert.rejects(rp.redeem(callback, checks));
});

test("V03 · unregistered callbacks, missing request bindings and disallowed scopes stop before login", async () => {
  const client = await registerClient(
    server,
    await registerUser(server, "binding"),
    "reader",
    "https://binding.test",
  );
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const { url } = await rp.begin();
  for (const [key, value] of [
    ["redirect_uri", "https://other.test/callback"],
    ["client_id", "unknown"],
    ["code_challenge", null],
    ["code_challenge_method", "plain"],
    ["nonce", null],
    ["state", null],
    ["scope", "profile"],
    ["scope", "openid groups"],
    ["scope", "openid offline_access"],
    ["response_type", "token"],
    ["code_challenge", "not-a-challenge"],
    ["redirect_uri", `${client.callback}?next=test`],
    ["resource", "https://unregistered.test"],
  ] as const) {
    const request = new URL(url);
    if (value === null) request.searchParams.delete(key);
    else request.searchParams.set(key, value);
    const response = await server.handle(new Request(request));
    assert.equal(response.status, 400, key);
    assert.equal(response.headers.get("location"), null);
    assert.equal(response.headers.get("set-cookie"), null);
  }
  const duplicate = new URL(url);
  duplicate.searchParams.append("client_id", client.id);
  assert.equal((await server.handle(new Request(duplicate))).status, 400);
  const fake = new URL(url);
  fake.host = "wrong.test";
  assert.equal((await server.handle(new Request(fake))).status, 400);
});

test("V03 · state, verifier, nonce and client must all belong to the login", async () => {
  const user = await registerUser(server, "oidc-bindings");
  const app = await registerClient(server, user, "reader", "https://binding-rp.test");
  const second = await registerClient(server, user, "reader", "https://other-rp.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  for (const key of ["expectedState", "pkceCodeVerifier", "expectedNonce"] as const) {
    const { url, checks } = await rp.begin("consent");
    let step = await browser.visit(url);
    if (step.pathname === "/sign-in")
      step = await browser.submit(step, {
        action: "login",
        email: user.email,
        password: user.password,
      });
    assert.equal(step.pathname, "/consent");
    const callback = await browser.submit(step, { action: "consent", accept: true });
    const response = await server.handle(
      new Request(`${issuer}/oauth2/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${second.id}:${second.secret}`).toString("base64")}`,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: callback.searchParams.get("code") ?? "",
          redirect_uri: second.callback,
          code_verifier: checks.pkceCodeVerifier,
        }),
      }),
    );
    assert.equal(response.status, 400);
    assert.equal((await response.json()).error, "invalid_grant");
    await assert.rejects(
      rp.redeem(callback, { ...checks, [key]: randomBytes(32).toString("base64url") }),
    );
    if (key !== "expectedNonce") await rp.redeem(callback, checks);
  }
});

test("V03 · real RP rejects an unexpected issuer or subject, missing verified email and untrusted keys", async () => {
  const person = await registerUser(server, "rp-evidence");
  const client = await registerClient(server, person, "reader", "https://real-rp.test");
  const browser = agent(origin, server.handle);
  for (const fault of ["issuer", "subject", "unverified", "jwks", "control"]) {
    let injected = false;
    const rp = await relyingParty(
      issuer,
      client,
      inProcess(async (request) => {
        const route = new URL(request.url).pathname;
        const response = await server.handle(request);
        if (route.endsWith("/jwks") && fault === "jwks") {
          injected = true;
          return Response.json({ keys: [] });
        }
        if (route.endsWith("/userinfo") && ["subject", "unverified"].includes(fault)) {
          assert.equal(response.status, 200);
          const json = await response.json();
          injected = true;
          return Response.json(
            fault === "subject"
              ? { ...json, sub: "different" }
              : { ...json, email_verified: false },
          );
        }
        return response;
      }),
    );
    const { url, checks } = await rp.begin("consent");
    let step = await browser.visit(url);
    if (step.pathname === "/sign-in")
      step = await browser.submit(step, {
        action: "login",
        email: person.email,
        password: person.password,
      });
    const callback = await browser.submit(step, { action: "consent", accept: true });
    if (fault === "issuer") {
      callback.searchParams.set("iss", "https://untrusted.test");
      injected = true;
    }
    if (fault === "control") {
      const { claims } = await rp.redeem(callback, checks);
      assert.ok(claims.sub === person.id);
    } else {
      await assert.rejects(rp.redeem(callback, checks), fault);
      assert.ok(injected, fault);
    }
  }
});

test("V03 · concurrent code exchange never hands two callers tokens", async () => {
  const { exchange } = await readerCode("redeem-once");
  const results = await Promise.all([exchange(), exchange()]);
  assert.deepEqual(results.map((response) => response.status).sort(), [200, 400]);
  for (const response of results) {
    const fields = await response.json();
    assert.equal(Boolean(fields.access_token && fields.id_token), response.ok);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
  }
});

test("V06 · missing nonce is rejected before login, even with a registered group callback", async () => {
  const owner = await registerUser(server, "group-owner");
  const client = await registerClient(server, owner, "admin", "https://directory.test", undefined, {
    groups: true,
  });
  const url = new URL(`${issuer}/oauth2/authorize`);
  url.search = requestWithoutNonce(client).toString();
  const response = await server.handle(new Request(url));
  assert.equal(response.status, 400);
  assert.equal(response.headers.get("location"), null);
  assert.equal(response.headers.get("set-cookie"), null);
  const next = new URL(url);
  next.searchParams.set("nonce", randomBytes(32).toString("base64url"));
  const login = await agent(origin, server.handle).visit(next);
  assert.equal(login.pathname, "/sign-in");
});

test("Blog and Notes share the center session, with separate grants and exact SDK callbacks", async (t) => {
  const database = await testDatabase();
  t.after(() => database.close());
  await migrateDatabase(database.pool);
  const sites = { blog: "https://blog.example.test", notes: "https://notes.example.test" };
  const callbackPath = "/auth/callback";
  const settings = {
    origin,
    secret: randomBytes(32).toString("hex"),
    catalog: catalog(
      JSON.stringify({
        blog: [sites.blog + callbackPath],
        notes: [sites.notes + callbackPath],
      }),
    ),
  };
  const withoutCatalog = createAuthority(database.pool, { origin, secret: settings.secret });
  const owner = await registerUser(withoutCatalog, "twosites");
  const register = (site: string) =>
    registerClient(withoutCatalog, owner, "reader", site, undefined, { callbackPath });
  const blog = await register(sites.blog);
  const notes = await register(sites.notes);
  assert.notEqual(blog.id, notes.id);
  const bindings = await deployLabClients(withoutCatalog, { blog, notes });
  const policies = catalog(bindings.SEER_ALLOWED_CALLBACKS);
  assert.deepEqual(policies, settings.catalog);
  const authority = createAuthority(database.pool, { ...settings, catalog: policies });
  const browser = agent(origin, authority.handle);
  for (const client of [blog, notes]) {
    const rp = await relyingParty(issuer, client, inProcess(authority.handle));
    const { url, checks } = await rp.begin();
    for (const callback of [
      `${client.origin}/callback`,
      client === blog ? notes.callback : blog.callback,
    ]) {
      const other = new URL(url);
      other.searchParams.set("redirect_uri", callback);
      assert.equal((await browser.request(other)).status, 400);
    }
    // A preset registration cannot outlive the manifest that approved it.
    assert.equal((await withoutCatalog.handle(new Request(url))).status, 400);
    let page = await browser.visit(url);
    if (client === blog) {
      assert.equal(page.pathname, "/sign-in");
      page = await browser.submit(page, {
        action: "login",
        email: owner.email,
        password: owner.password,
      });
    }
    assert.equal(page.pathname, "/consent");
    const result = await browser.submit(page, { action: "consent", accept: true });
    assert.equal(result.pathname, callbackPath);
    const { claims, profile } = await rp.redeem(result, checks);
    assert.equal(claims.sub, owner.id);
    assert.equal(claims.aud, client.id);
    assert.equal(profile.groups, undefined);
  }
});
