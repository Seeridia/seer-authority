import assert from "node:assert/strict";
import { test } from "node:test";
import { GET as frameSvg } from "@/app/api/v1/frame/assets/[name]/route";
import { published } from "@/server/access/rules";
import { createAuthority } from "@/server/authority";
import { publishedAccess } from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { handleFrame } from "@/server/provider/frame";
import { frameOrigins, requestFrameOrigin } from "@/server/provider/frame-origin";
import { registerClient, registerUser } from "./support/fixtures";
import { memberLab, password } from "./support/member";
import { inProcess, relyingParty } from "./support/protocol";
import { hardwareKey } from "./support/security-key";

const frameOrigin = "https://login.example.test";
const privateFrameOrigin = "https://login.private.test:8443";
const privateIngressKey = password();
const frames = { frameOrigin, privateFrameOrigin, privateIngressKey };

test("frame documents and assets require separate HTTPS hosts and explicit private trust", () => {
  const settings = {
    ...frames,
    origin: "https://id.example.test",
    serviceOrigin: "https://service.example.test",
    adminOrigin: "https://admin.example.test",
    secret: password(),
  };
  const headers = new Headers({ host: new URL(privateFrameOrigin).host });
  assert.equal(requestFrameOrigin(settings, headers), undefined);
  headers.set("x-seer-private-ingress", password());
  assert.equal(requestFrameOrigin(settings, headers), undefined);
  headers.set("x-seer-private-ingress", privateIngressKey);
  assert.equal(requestFrameOrigin(settings, headers), privateFrameOrigin);
  for (const disabled of [
    { privateFrameOrigin: undefined },
    { privateIngressKey: undefined },
    { privateIngressKey: "short" },
  ]) {
    assert.equal(requestFrameOrigin({ ...settings, ...disabled }, headers), undefined);
    assert.equal(frameOrigins({ ...settings, ...disabled }).privateFrameOrigin, undefined);
  }
  for (const value of [
    settings.origin + ":8443",
    settings.serviceOrigin,
    settings.adminOrigin + ":8443",
    "http://frame.example.test",
    "https://*.example.test",
    "https://frame.example.test.",
    "https://user@frame.example.test",
    privateFrameOrigin + "/",
  ]) {
    headers.set("host", new URL(value).host);
    assert.equal(
      requestFrameOrigin({ ...settings, privateFrameOrigin: value }, headers),
      undefined,
    );
    assert.equal(
      requestFrameOrigin(
        { ...settings, frameOrigin: value, privateFrameOrigin: undefined },
        headers,
      ),
      undefined,
    );
  }
  headers.set("host", new URL(frameOrigin).host);
  headers.delete("x-seer-private-ingress");
  assert.equal(requestFrameOrigin(settings, headers), frameOrigin);
  assert.equal(requestFrameOrigin({ ...settings, frameOrigin: undefined }, headers), undefined);
  for (const privateFrameOrigin of [frameOrigin, frameOrigin + ":8443"]) {
    const conflict = { ...settings, privateFrameOrigin };
    assert.equal(frameOrigins(conflict).frameOrigin, undefined);
    assert.equal(requestFrameOrigin(conflict, headers), undefined);
  }
});

test("frame SVGs enforce the document boundary and never set cookies or allow caching", async (t) => {
  const settings = { ...frames, origin: "https://id.example.test", secret: password() };
  const runtime = globalThis as typeof globalThis & { seerRuntime?: { settings: typeof settings } };
  assert.equal(runtime.seerRuntime, undefined);
  runtime.seerRuntime = { settings };
  t.after(() => {
    delete runtime.seerRuntime;
  });
  async function asset(origin: string, proof = "", name = "flower") {
    const request = new Request(`${origin}/api/v1/frame/assets/${name}`, {
      headers: { host: new URL(origin).host, "x-seer-private-ingress": proof },
    });
    const response = await frameSvg(request, { params: Promise.resolve({ name }) });
    assert.equal(response.headers.has("set-cookie"), false);
    assert.equal(response.headers.get("cache-control"), "private, no-store");
    return response;
  }
  for (const response of [
    await asset(frameOrigin),
    await asset(privateFrameOrigin, privateIngressKey),
  ]) {
    assert.equal(response.status, 200);
    assert.equal(response.headers.get("content-type"), "image/svg+xml");
    assert.equal(response.headers.get("cross-origin-resource-policy"), "same-origin");
  }
  assert.equal((await asset(settings.origin, privateIngressKey)).status, 404);
  assert.equal((await asset(privateFrameOrigin)).status, 404);
  assert.equal((await asset(privateFrameOrigin, password())).status, 404);
  assert.equal((await asset(privateFrameOrigin, privateIngressKey, "unknown")).status, 404);
});

test("a self-registered client with a private policy keeps its frame, factor and issuer bound", async (t) => {
  const lab = await memberLab(t);
  const settings = { ...lab.config, ...frames };
  assert.throws(
    () => createAuthority(lab.pool, { ...settings, adminOrigin: "https://login.private.test" }),
    /dedicated HTTPS hostname/,
  );
  const server = createAuthority(lab.pool, settings);
  const group = "project-owners";
  const member = await registerUser(server, "projectowner", { totp: true, group });
  const parent = "https://project.example.test";
  const owner = await registerUser(server, "frameowner");
  const client = await registerClient(server, owner, "admin", parent, undefined, { group });
  const issuer = settings.origin + "/api/auth";
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const { url, checks } = await rp.begin();
  const base = privateFrameOrigin + "/api/v1/frame";
  const begin = base + url.search;
  const jar = new Map<string, string>();
  async function request(
    href: string | URL,
    data?: Record<string, string>,
    extra?: Record<string, string>,
  ) {
    const target = new URL(href);
    const response = await handleFrame(
      server,
      settings,
      new Request(target, {
        method: data ? "POST" : "GET",
        headers: {
          host: target.host,
          "sec-fetch-dest": "iframe",
          "sec-fetch-site": data ? "same-origin" : "cross-site",
          "x-seer-private-ingress": privateIngressKey,
          cookie: [...jar.values()].join("; "),
          ...(data && { origin: target.origin }),
          ...extra,
        },
        body: data && new URLSearchParams(data),
      }),
    );
    for (const line of response.headers.getSetCookie()) {
      assert.match(line, /^__Host-seer\./);
      assert.match(line, /; SameSite=None; Partitioned$/);
      assert.match(line, /; Secure/i);
      assert.match(line, /; HttpOnly/i);
      assert.doesNotMatch(line, /; Domain=/i);
      const name = line.split("=")[0] ?? "";
      if (/Max-Age=0/i.test(line) || line.startsWith(`${name}=;`)) jar.delete(name);
      else jar.set(name, line.split(";")[0] ?? "");
    }
    return response;
  }
  async function publish(origins: string[]) {
    const { book, version } = await published(server.db);
    const binding = book.apps.find((item) => item.clientId === client.id);
    assert.ok(binding);
    binding.privateNetwork = true;
    binding.origins = origins;
    await server.db.insert(publishedAccess).values({
      version: version + 1,
      actor: member.id,
      document: book,
    });
  }
  function redirect(response: Response) {
    assert.equal(response.status, 303);
    return new URL(response.headers.get("location") ?? "");
  }
  async function display(response: Response, expected: RegExp) {
    const url = redirect(response);
    assert.equal(url.origin, privateFrameOrigin);
    assert.equal(url.searchParams.get("parent"), parent);
    const page = await request(url);
    assert.equal(page.status, 200);
    assert.ok(page.headers.get("content-security-policy")?.includes(`frame-ancestors ${parent};`));
    const body = await page.text();
    assert.match(body, expected);
    assert.ok(!body.includes(checks.expectedState));
    return url.searchParams.get("flow") ?? "";
  }
  assert.equal((await request(begin)).status, 403);
  await publish([parent]);
  for (const proof of ["", password()]) {
    const refused = await request(begin, undefined, { "x-seer-private-ingress": proof });
    assert.equal(refused.status, 404);
    assert.equal(refused.headers.has("set-cookie"), false);
    assert.equal(await refused.text(), "");
  }
  const wrong = new URL(begin);
  wrong.searchParams.set("redirect_uri", client.callback + "/other");
  assert.equal((await request(wrong)).status, 403);
  const publicBase = frameOrigin + "/api/v1/frame";
  const denied = await request(publicBase + url.search);
  assert.equal(denied.status, 403);
  assert.equal(denied.headers.has("set-cookie"), false);
  const help = await denied.text();
  assert.ok(!help.includes(privateFrameOrigin));
  assert.doesNotMatch(help, /<form|name="password"/);

  const key = hardwareKey(settings.origin);
  const device = lab.client(server);
  const headers = await privateHeaders(server.auth, member.id);
  for (const cookie of headers.get("cookie")?.split("; ") ?? []) {
    const i = cookie.indexOf("=");
    device.jar.set(cookie.slice(0, i), cookie.slice(i + 1));
  }
  const options = await device.post("factor/register-options", {
    name: "USB",
    password: member.password,
    code: member.totp?.generate(),
  });
  assert.equal(options.status, 200);
  assert.equal(
    (await device.post("factor/register", key.register(await options.json()))).status,
    200,
  );

  const flow = await display(await request(begin), /已连接私网/);
  const login = { flow, action: "login", email: member.email, password: member.password };
  assert.equal((await request(base, login, { origin: frameOrigin })).status, 403);
  assert.equal((await request(publicBase, login)).status, 403);
  assert.equal((await request(base, login, { "x-seer-private-ingress": "" })).status, 404);
  const factor = await display(await request(base, login), /双重验证/);
  const query = { flow: factor, action: "factor-options" };
  const fetch = { "sec-fetch-dest": "empty" };
  assert.equal((await request(publicBase, query, fetch)).status, 403);
  async function sign(origin: string) {
    const challenge = await request(base, query, fetch);
    assert.equal(challenge.status, 200);
    const assertion = key.authenticate(await challenge.json(), {
      origin,
      crossOrigin: true,
      topOrigin: parent,
    });
    return request(base, { flow: factor, action: "totp", securityKey: JSON.stringify(assertion) });
  }
  assert.equal((await sign(frameOrigin)).headers.has("location"), false);
  assert.equal(jar.has("__Host-seer.frame-session"), false);
  const consent = await display(await sign(privateFrameOrigin), /允许并继续/);
  const approve = { flow: consent, action: "consent", accept: "true" };
  await publish([]);
  assert.equal((await request(base, approve)).status, 403);
  await publish([parent]);
  const callback = redirect(await request(base, approve));
  assert.equal(callback.origin + callback.pathname, client.callback);
  assert.equal(callback.searchParams.get("iss"), issuer);
  assert.equal((await rp.redeem(callback, checks)).claims.sub, member.id);
  assert.equal((await request(base, approve)).status, 403);
});
