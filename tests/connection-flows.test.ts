import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { createRequire, registerHooks } from "node:module";
import { type TestContext, test } from "node:test";
import { eq } from "drizzle-orm";
import { renderToStaticMarkup } from "react-dom/server";
import type { Query } from "@/components/authorization-page";
import { createAuthority } from "@/server/authority";
import { account, session, user } from "@/server/db/auth-schema";
import { authorityAdmin, loginSource } from "@/server/db/schema";
import { readConnectionPolicy, writeConnectionPolicy } from "@/server/identity/connection-policy";
import { privateHeaders } from "@/server/identity/private-session";
import type { Connection } from "@/server/identity/providers";
import { digest } from "@/server/provider/request";
import { registerClient, registerUser, sessionCookie } from "./support/fixtures";
import { authorize, beginLink, callback, link, targetProof } from "./support/link";
import { memberLab, memberOrigin as origin, password } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

async function fixture(t: TestContext) {
  const lab = await memberLab(t);
  const ingress = password();
  const subject = "test-user";
  const google: Connection = {
    id: "google",
    adapter: "google",
    label: "Google",
    providerId: "oidc:" + digest("https://accounts.google.com"),
    revision: password(),
    status: "ready",
    provider: {
      async authorize(state) {
        return new URL(`https://accounts.google.com/o/oauth2/v2/auth?state=${state}`);
      },
      async identify() {
        return { id: subject, email: "shared@example.test" };
      },
    },
  };
  const settings = {
    ...lab.config,
    privateIngressKey: ingress,
    connections: [google],
    github: {
      async authorize(state: string) {
        return new URL(`https://github.com/login/oauth/authorize?state=${state}`);
      },
      async identify() {
        return { id: "123", email: "shared@example.test" };
      },
    },
  };
  const server = createAuthority(lab.pool, settings);
  const browser = () => agent(origin, server.handle);
  const { db } = server;
  const configure = async (enabled = true, emergency = false) => {
    const policy = await readConnectionPolicy(db, settings, "google");
    return db.transaction((tx) =>
      writeConnectionPolicy(tx, settings, { ...policy, enabled }, emergency),
    );
  };
  return {
    db,
    server,
    settings,
    browser,
    google,
    ingress,
    configure,
  };
}
type Browser = ReturnType<typeof agent>;
async function start(b: Browser, id: string, linkTicket?: string) {
  const res = await b.request(`/api/v1/identity/${id}/start`, { linkTicket });
  assert.equal(res.status, 200);
  return callback((await res.json()).location, id);
}
test("Google · only a bound original identity can authorize linking, no email merge, alternative proof required to unlink", async (t) => {
  const { db, browser, configure } = await fixture(t);
  const b = browser();
  assert.equal((await b.request("/api/v1/identity/google/start", {})).status, 403);
  assert.equal((await b.request("/api/v1/identity/qq/start", {})).status, 404);
  assert.equal((await b.request("/api/v1/identity/qq/callback")).status, 404);
  await configure();
  const attempted = await beginLink(b, false, null, "link", "google");
  assert.equal(
    (await b.visit(await start(b, "github", attempted))).searchParams.get("result"),
    "failed",
  );
  assert.equal((await db.select().from(user)).length, 0);
  assert.equal((await b.visit(await start(b, "github"))).pathname, "/account/overview");
  const [original] = await db.select().from(user);
  assert.ok(original);
  const verify = await beginLink(b, true, null, "link", "google");
  const checked = await b.visit(await start(b, "github", verify));
  const proof = await targetProof(b, checked.searchParams.get("ticket") ?? "", "google");
  assert.equal((await (await link(b, "inspect", proof)).json()).login, "s•••@example.test");
  assert.equal((await link(b, "confirm", proof)).status, 200);
  assert.deepEqual(
    (await db.select().from(loginSource)).map((s) => s.method),
    ["github"],
  );
  const other = browser();
  assert.equal((await other.visit(await start(other, "google"))).pathname, "/account/overview");
  assert.equal((await db.select().from(user)).length, 1);
  assert.ok((await db.select().from(account)).every((a) => a.userId === original.id));
  const removal = await beginLink(b, true, null, "unlink", "google");
  assert.equal(
    (await b.request("/api/v1/identity/google/start", { linkTicket: removal })).status,
    403,
  );
  const ready = await b.visit(await start(b, "github", removal));
  assert.equal((await link(b, "confirm", ready.searchParams.get("ticket") ?? "")).status, 200);
  assert.equal((await other.request("/api/v1/me/profile")).status, 401);
  const third = browser();
  assert.equal((await third.visit(await start(third, "google"))).pathname, "/account/overview");
  assert.equal((await db.select().from(user)).length, 2);
  const associate = await beginLink(b, true, null, "link", "google");
  const next = await b.visit(await start(b, "github", associate));
  const held = await authorize(b, next.searchParams.get("ticket") ?? "", "google");
  assert.equal((await b.visit(held)).searchParams.get("result"), "occupied");
  assert.equal((await db.select().from(user)).length, 2);
  assert.equal(await configure(false), "would_orphan");
});
test("Google · reject cross-provider callbacks, revision changes and interrupted login before registration", async (t) => {
  const { browser, db, google, configure } = await fixture(t);
  await configure();
  const b = browser();
  const declined = new URL(await start(b, "google"));
  const replay = new URL(declined);
  declined.searchParams.delete("code");
  declined.searchParams.set("error", "access_denied");
  assert.equal((await b.visit(declined)).searchParams.get("result"), "cancel");
  assert.equal((await b.visit(replay)).searchParams.get("result"), "failed");
  assert.equal((await db.select().from(session)).length, 0);
  const issued = await start(b, "google");
  const crossed = new URL(issued);
  crossed.pathname = "/api/v1/identity/github/callback";
  crossed.searchParams.set("iss", "https://github.com/login/oauth");
  assert.equal((await b.visit(crossed)).searchParams.get("result"), "failed");
  await configure(false, true);
  await configure();
  assert.equal((await b.visit(issued)).searchParams.get("result"), "failed");
  const fresh = await start(b, "google");
  google.revision = password();
  assert.equal((await b.visit(fresh)).searchParams.get("result"), "failed");
  assert.equal((await db.select().from(user)).length, 0);
});

test("Google · a failed preferred sign-in offers an explicit retry, another method and app cancellation", async (t) => {
  const { server, settings, browser, google, configure } = await fixture(t);
  await configure();
  const registrar = await registerUser(server, "registrar");
  const reader = await registerClient(server, registrar, "reader", "https://blog.test");
  const rp = await relyingParty(`${origin}/api/auth`, reader, inProcess(server.handle));
  const { url } = await rp.begin("login");
  url.searchParams.set("seer_method", "google");
  const client = browser();
  const flow = (await client.visit(url)).searchParams.get("flow");
  assert.ok(flow && google.provider);
  const startLogin = async () => {
    const request = await client.request("/api/v1/identity/google/start", { flow });
    assert.equal(request.status, 200);
    return callback((await request.json()).location, "google");
  };
  google.provider.identify = async () => ({ id: "" });
  const recovery = await client.visit(await startLogin());
  assert.equal(recovery.href, `${origin}/sign-in?flow=${flow}&failed=google`);
  // Render the actual sign-in page with this lab's runtime and browser cookies.
  const runtime = globalThis as typeof globalThis & {
    seerRuntime?: { server: typeof server; settings: typeof settings };
  };
  assert.equal(runtime.seerRuntime, undefined);
  runtime.seerRuntime = { server, settings };
  t.after(() => {
    delete runtime.seerRuntime;
  });
  const cookie = [...client.jar].map(([k, v]) => `${k}=${v}`).join("; ");
  const headers = new Headers({ cookie, host: new URL(origin).host });
  t.mock.method(createRequire(import.meta.url)("next/headers"), "headers", async () => headers);
  const styles = registerHooks({
    load(url, context, next) {
      if (url.endsWith("/verification.css"))
        return { format: "module", source: "", shortCircuit: true };
      return next(url, context);
    },
  });
  t.after(() => styles.deregister());
  const { default: signIn } = await import("@/app/(auth)/sign-in/page");
  const params = Object.fromEntries(recovery.searchParams);
  const render = async (query: Awaited<Query>) =>
    renderToStaticMarkup(await signIn({ searchParams: Promise.resolve(query) }));
  const html = await render(params);
  assert.match(
    html,
    /Reader.*blog\.test.*第三方登录未完成.*重试 Google 登录.*使用其他登录方式.*取消并返回应用/,
  );
  assert.ok(html.includes(`href="/sign-in?flow=${flow}"`));
  assert.doesNotMatch(html, /登录个人中心|redirect_uri|code_challenge/);
  for (const invalid of [
    { ...params, returnTo: "https://other.test/" },
    { ...params, failed: "https://other.test/" },
    { ...params, flow: [flow, flow] },
  ])
    assert.match(await render(invalid), /登录请求已失效/);
  headers.delete("cookie");
  assert.match(await render(params), /登录请求已失效/);
  headers.set("cookie", cookie);
  const ticket = await beginLink(client, false, flow);
  const verification = await client.visit(await start(client, "google", ticket));
  assert.equal(verification.href, `${origin}/sign-in/link?result=failed`);
  const retry = await startLogin();
  google.provider.identify = async () => {
    await configure(false, true);
    throw new Error("Connection unavailable");
  };
  const closed = await client.visit(retry);
  assert.equal(closed.href, `${origin}/sign-in/link?result=failed`);
  assert.match(await render(params), /登录请求已失效/);
});

test("Google · concurrent first authorizations create one user, reuse the same subject and keep both sessions", async (t) => {
  const { browser, db, google, configure } = await fixture(t);
  await configure();
  const devices = [browser(), browser()];
  const callbacks = await Promise.all(
    devices.map(async (b) => ({ b, url: await start(b, "google") })),
  );
  const destinations = await Promise.all(callbacks.map(({ b, url }) => b.visit(url)));
  for (const next of destinations) assert.equal(next.pathname, "/account/overview");
  const users = await db.select().from(user);
  assert.equal(users.length, 1);
  const identities = await db
    .select()
    .from(account)
    .where(eq(account.providerId, google.providerId));
  assert.equal(identities.length, 1);
  assert.equal(identities[0]?.userId, users[0]?.id);
  const sessions = await db.select().from(session);
  assert.equal(sessions.length, 2);
  for (const row of sessions) assert.equal(row.userId, users[0]?.id);
});

test("Console · discovery, isolated authorization test, proof, activation, redaction and replay", async (t) => {
  const { server, db, browser, ingress, google } = await fixture(t);
  const admin = await registerUser(server, "manager", { totp: true });
  await db.insert(authorityAdmin).values({ userId: admin.id });
  const client = await registerClient(
    server,
    await registerUser(server, "blog-owner"),
    "reader",
    "https://blog.example.test",
  );
  const directory = "/api/v1/identity/connections?client_id=" + client.id;
  let cookie = (await privateHeaders(server.auth, admin.id)).get("cookie") ?? "";
  function request(
    path: string,
    method = "GET",
    body?: object,
    headers: Record<string, string> = {},
  ) {
    return server.handle(
      new Request(origin + "/api/v1/" + path, {
        method,
        headers: {
          origin,
          cookie,
          "x-seer-private-ingress": ingress,
          "content-type": "application/json",
          ...headers,
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
  }
  const login = await request("admin/session", "POST", { code: admin.totp?.generate() });
  assert.equal(login.status, 200);
  cookie += "; " + sessionCookie(login.headers);
  const get = async () => {
    const res = await request("admin/connections");
    assert.equal(res.status, 200);
    const data = await res.json();
    assert.ok(!JSON.stringify(data).includes(google.revision));
    return data.items.find((c: { id: string }) => c.id === "google");
  };
  const item = await get();
  assert.equal(item.enabled, false);
  const target = { id: item.id, revision: item.revision };
  const headers = { "if-match": '"1"', "idempotency-key": randomUUID() };
  const apply = () =>
    request(
      "admin/connections",
      "PUT",
      { ...target, mode: "active", allowed: [client.id], excluded: [] },
      headers,
    );
  assert.equal((await apply()).status, 409);
  const b = browser();
  assert.equal((await b.request("/api/v1/admin/connections")).status, 404);
  // A 404 means a legacy issuer to the SDK. Never negotiate that fallback
  // for an unknown application or ambiguous client selector.
  for (const query of ["client_id=unknown", "client_id=a&client_id=b", ""]) {
    assert.equal((await b.request("/api/v1/identity/connections?" + query)).status, 400);
  }
  assert.equal(
    (await request("admin/connections/test", "POST", { ...target, clientSecret: "disallowed" }))
      .status,
    400,
  );
  assert.deepEqual((await (await b.request(directory)).json()).connections, [
    { id: "github", label: "GitHub" },
  ]);
  const before = await db.select().from(session);
  const res = await request("admin/connections/test", "POST", target);
  assert.equal(res.status, 200);
  const url = new URL((await res.json()).location);
  const redirect = await b.visit(url);
  assert.equal((await b.request(url)).status, 403);
  const response = await b.request(callback(redirect.href, "google"));
  assert.equal(response.status, 200);
  assert.equal((await get()).tested, true);
  assert.equal(
    (await db.select().from(account).where(eq(account.providerId, google.providerId))).length,
    0,
  );
  assert.equal((await db.select().from(session)).length, before.length);
  assert.equal((await b.request("/api/v1/me/profile")).status, 401);
  const challenge = await apply();
  assert.equal(challenge.status, 403);
  const verify = await request("step-up/verify", "POST", {
    challenge: (await challenge.json()).challenge,
    code: admin.totp?.generate({ timestamp: Date.now() + 30000 }),
  });
  assert.equal(verify.status, 204);
  assert.equal((await apply()).status, 200);
  assert.equal((await apply()).status, 200);
  assert.equal((await get()).version, 2);
  assert.deepEqual((await (await b.request(directory)).json()).connections, [
    { id: "github", label: "GitHub" },
    { id: "google", label: "Google" },
  ]);
});
