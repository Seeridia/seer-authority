import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { published } from "@/server/access/rules";
import { catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { publishedAccess } from "@/server/db/schema";
import type { Mail } from "@/server/identity/mail";
import { handleFrame } from "@/server/provider/frame";
import { deployLabClients, registerClient, registerUser } from "./support/fixtures";
import { testDatabase } from "./support/postgres";
import { inProcess, relyingParty } from "./support/protocol";

const site = "https://reader.test:4567";
const frameOrigin = "https://frame.example.test";
const base = `${frameOrigin}/api/v1/frame`;
function location(r: Response) {
  assert.equal(r.status, 303);
  return new URL(r.headers.get("location") ?? "");
}

test("registered frame binds origins, handles email and password, and retires switched and cancelled steps", async (t) => {
  const db = await testDatabase();
  t.after(() => db.close());
  await migrateDatabase(db.pool);
  const inbox: Mail[] = [];
  const settings = {
    origin: "https://issuer.test",
    secret: randomBytes(32).toString("hex"),
    frameOrigin,
    catalog: catalog(JSON.stringify({ blog: [`${site}/callback`] })),
    mailer: async (message: Mail) => {
      inbox.push(message);
    },
    privateIngressKey: randomBytes(32).toString("hex"),
  };
  const server = createAuthority(db.pool, settings);
  const owner = await registerUser(server, "frameowner");
  const member = await registerUser(server, "framereader");
  const client = await registerClient(server, owner, "reader", site);
  await deployLabClients(server, { blog: client });
  const rp = await relyingParty(`${settings.origin}/api/auth`, client, inProcess(server.handle));
  const jar = new Map<string, string>();
  const request = async (
    url: string | URL,
    data?: Record<string, string>,
    overrides?: Record<string, string>,
  ) => {
    const response = await handleFrame(
      server,
      settings,
      new Request(url, {
        method: data ? "POST" : "GET",
        headers: {
          host: new URL(frameOrigin).host,
          "sec-fetch-dest": "iframe",
          "sec-fetch-site": data ? "same-origin" : "cross-site",
          ...(data ? { origin: frameOrigin } : {}),
          cookie: [...jar.values()].join("; "),
          ...overrides,
        },
        body: data ? new URLSearchParams(data) : undefined,
      }),
    );
    for (const value of response.headers.getSetCookie()) {
      assert.match(value, /; SameSite=None; Partitioned$/);
      assert.match(value, /HttpOnly/i);
      assert.match(value, /Secure/);
      assert.doesNotMatch(value, /Domain=/i);
      jar.set(value.split("=")[0] ?? "", value.split(";")[0] ?? "");
    }
    return response;
  };
  let { version } = await published(server.db);
  async function register(origins: string[], privateNetwork = false) {
    await server.db.insert(publishedAccess).values({
      version: ++version,
      actor: owner.id,
      document: {
        sets: [],
        rules: [],
        apps: [
          {
            minutes: 60,
            clientId: client.id,
            origins,
            privateNetwork,
            mfa: false,
            fallback: true,
            order: [],
          },
        ],
      },
    });
  }
  const start = await rp.begin();
  const url = base + start.url.search;
  assert.equal((await request(url)).status, 403);
  await register(["https://reader.test"]);
  assert.equal((await request(url)).status, 403);
  await register([site], true);
  for (const proof of ["", settings.privateIngressKey]) {
    const refused = await request(url, undefined, { "x-seer-private-ingress": proof });
    assert.equal(refused.status, 403);
    assert.equal(refused.headers.has("set-cookie"), false);
    const help = await refused.text();
    assert.match(help, /私网/);
    assert.doesNotMatch(help, /<form|name="password"/);
  }
  const invalid = new URL(url);
  invalid.searchParams.set("redirect_uri", `${site}/callback/other`);
  assert.equal(
    (await request(invalid)).headers.get("content-security-policy"),
    "default-src 'none'; frame-ancestors 'none'",
  );
  await register([site]);
  assert.equal((await request(url, undefined, { host: "issuer.test" })).status, 404);
  assert.equal((await request(url, undefined, { "sec-fetch-dest": "document" })).status, 404);
  for (const extra of ["&prompt=login", "&seer_method=github", "&client_id=fake", "&unknown=1"])
    assert.ok((await request(url + extra)).status >= 400);
  const wrong = new URL(url);
  wrong.searchParams.set("redirect_uri", `${site}/callback/other`);
  assert.equal((await request(wrong)).status, 403);
  const login = location(await request(url));
  const flow = login.searchParams.get("flow") ?? "";
  const blocked = await request(login, undefined, { cookie: "" });
  assert.equal(blocked.status, 403);
  const help = await blocked.text();
  assert.match(help, /此浏览器暂时无法在这里登录/);
  assert.doesNotMatch(help, /<form|name="password"/);
  const page = await request(login);
  assert.equal(page.status, 200);
  assert.ok(page.headers.get("content-security-policy")?.includes(`frame-ancestors ${site};`));
  const html = await page.text();
  assert.match(html, /使用邮箱继续/);
  assert.match(html, /使用通行密钥/);
  const options = { action: "passkey-options", flow };
  assert.equal((await request(base, options)).status, 403);
  assert.equal(
    (await request(base, options, { "sec-fetch-dest": "empty", origin: site })).status,
    403,
  );
  const response = await request(base, options, { "sec-fetch-dest": "empty" });
  assert.equal(response.status, 200);
  assert.equal((await response.json()).options.rpId, new URL(settings.origin).hostname);
  assert.doesNotMatch(html, /postMessage|window\.open|target=|window\.top/);
  assert.ok(!html.includes(start.checks.expectedState));
  const password = { flow, action: "login", email: member.email, password: member.password };
  assert.equal((await request(base, password, { origin: site })).status, 403);
  assert.equal((await request(base, password, { "sec-fetch-site": "same-site" })).status, 403);
  await register([]);
  assert.equal((await request(base, password)).status, 403);
  await register([site]);
  const consent = location(await request(base, password));
  assert.match(await (await request(consent)).text(), /允许并继续/);
  const approval = {
    action: "consent",
    flow: consent.searchParams.get("flow") ?? "",
    accept: "true",
  };
  const callback = location(await request(base, approval));
  assert.equal((await rp.redeem(callback, start.checks)).claims.sub, member.id);
  assert.equal((await request(base, approval)).status, 403);
  const next = await rp.begin();
  const choose = location(await request(base + next.url.search));
  assert.match(await (await request(choose)).text(), /继续登录 Blog/);
  const old = choose.searchParams.get("flow") ?? "";
  const other = location(await request(base, { flow: old, action: "switch" }));
  assert.equal((await request(base, { ...approval, flow: old })).status, 403);
  const switched = other.searchParams.get("flow") ?? "";
  assert.notEqual(switched, old);
  const mail = async (id: string, email: string, action = "email") => {
    const r = await request(base, { flow: id, action, email });
    assert.equal(r.status, 200);
    const ticket = (await r.text()).match(/name="ticket" value="([\w-]+)"/)?.[1];
    assert.ok(ticket);
    await server.deliverMail();
    const message = inbox.at(-1);
    assert.ok(message && "code" in message);
    return { ticket, action: "verify", code: message.code, flow: id };
  };
  const original = await mail(switched, "missing@example.test", "bound");
  const declined = await request(base, original);
  assert.doesNotMatch(await declined.text(), /创建账户/);
  const withdrawn = await mail(switched, owner.email, "bound");
  assert.equal(
    (await request(base, { flow: switched, action: "back", ticket: withdrawn.ticket })).status,
    200,
  );
  assert.equal((await request(base, withdrawn)).status, 403);
  const known = await mail(switched, owner.email, "bound");
  const another = location(
    await request(base + (await rp.begin()).url.search, undefined, { cookie: "" }),
  );
  assert.equal(
    (await request(base, { ...known, flow: another.searchParams.get("flow") ?? "" })).status,
    403,
  );
  const returned = location(await request(base, known));
  const confirmed = location(
    await request(base, { ...approval, flow: returned.searchParams.get("flow") ?? "" }),
  );
  assert.equal((await rp.redeem(confirmed, next.checks)).claims.sub, owner.id);
  const fresh = await mail(another.searchParams.get("flow") ?? "", "newmember@example.test");
  const signup = await request(base, fresh);
  assert.match(await signup.text(), /设置用户名/);
  const created = location(
    await request(base, {
      flow: fresh.flow,
      action: "create",
      ticket: fresh.ticket,
      username: "freshaccount",
    }),
  );
  assert.match(await (await request(created)).text(), /freshaccount/);
  const cancel = { flow: created.searchParams.get("flow") ?? "", action: "cancel" };
  assert.equal(location(await request(base, cancel)).searchParams.get("error"), "access_denied");
  assert.equal((await request(base, cancel)).status, 403);
});
