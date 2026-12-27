// After npm run build, run against an adjacent trusted SDK checkout with dependencies installed:
// SEER_SDK_SOURCE=../seer-sdk ./node_modules/.bin/tsx scripts/sdk-embedded.ts
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { chromium } from "@playwright/test";
import { published } from "@/server/access/rules";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { publishedAccess } from "@/server/db/schema";
import { nodeHandler } from "../adapters/blog/node";
import { deployLabClients, registerClient, registerUser } from "../tests/support/fixtures";
import { laboratory } from "../tests/support/https";
import { testDatabase } from "../tests/support/postgres";

const shell = `<!doctype html><html lang=zh><meta charset=utf-8><meta name=viewport content="width=device-width,initial-scale=1"><link rel=stylesheet href=/sdk.css><title>Blog</title><textarea aria-label="草稿"></textarea><button id=login>登录</button><button id=logout>退出</button><output></output><script type=module src="/client.js"></script></html>`;
const clientJS = `import {createAuth} from '/sdk.js'
const auth=createAuth()
const output=document.querySelector('output')
auth.subscribe(s=>{output.textContent=s.status+' '+s.phase})
document.querySelector('#login').onclick=()=>auth.signIn({mode:'embedded'})
document.querySelector('#logout').onclick=()=>auth.signOut()
auth.getSession()`;
let stage = "SDK";
async function execute() {
  const root = process.env.SEER_SDK_SOURCE;
  if (!root) throw Error("Provide SEER_SDK_SOURCE");
  const sdk = resolve(root, "packages");
  const { createAuth } = await import(pathToFileURL(resolve(sdk, "server/index.js")).href);
  const js = await readFile(resolve(sdk, "browser/index.js"), "utf8");
  const style = await readFile(resolve(sdk, "browser/style.css"), "utf8");
  const db = await testDatabase();
  try {
    await migrateDatabase(db.pool);
    const lab = await laboratory();
    try {
      const secret = randomBytes(32).toString("hex");
      const authority = createAuthority(db.pool, {
        origin: lab.origin,
        serviceOrigin: lab.serviceOrigin,
        secret,
      });
      const person = await registerUser(authority, "sdk-person");
      const reader = await registerClient(authority, person, "reader", lab.reader, undefined, {
        callbackPath: "/auth/callback",
      });
      const manifest = await deployLabClients(authority, { blog: reader });
      const { book, version } = await published(authority.db);
      const binding = book.apps.find((b) => b.clientId === reader.id);
      assert.ok(binding?.fallback);
      binding.origins = [lab.reader];
      await authority.db
        .insert(publishedAccess)
        .values({ version: version + 1, actor: person.id, document: book });
      stage = "local TLS";
      await lab.start(db.url, secret, { ...manifest, SEER_FRAME_ORIGIN: lab.manager });
      const gateway = lab.handlers.get(lab.origin);
      assert.ok(gateway);
      lab.handlers.set(lab.manager, gateway);
      const auth = createAuth({
        issuer: lab.issuer,
        frameOrigin: lab.manager,
        appUrl: lab.reader,
        scopes: ["profile", "email"],
        clientId: reader.id,
        clientSecret: reader.secret,
        fetch: lab.transport,
      });
      lab.handlers.set(
        lab.reader,
        nodeHandler(lab.reader, async (req) => {
          const path = new URL(req.url).pathname;
          if (path.startsWith("/auth/")) return auth.handle(req);
          if (path === "/private") {
            const session = await auth.guard(req);
            return session instanceof Response ? session : new Response("ok");
          }
          const body =
            path === "/sdk.js"
              ? js
              : path === "/sdk.css"
                ? style
                : path === "/client.js"
                  ? clientJS
                  : shell;
          return new Response(body, {
            headers: {
              "referrer-policy": "same-origin",
              "content-type":
                (path.endsWith(".js")
                  ? "text/javascript"
                  : path.endsWith(".css")
                    ? "text/css"
                    : "text/html") + "; charset=utf-8",
              "content-security-policy":
                "default-src 'self';frame-src " +
                lab.manager +
                " 'self';base-uri 'none';frame-ancestors 'none'",
            },
          });
        }),
      );
      const browser = await chromium.launch({
        args: lab.args,
        channel: existsSync(chromium.executablePath()) ? undefined : "chrome",
      });
      try {
        const context = await browser.newContext({ viewport: { width: 360, height: 760 } });
        await context.route("**/*", (r) =>
          [lab.reader, lab.manager].includes(new URL(r.request().url()).origin)
            ? r.continue()
            : r.abort(),
        );
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        const guard = () => page.evaluate(async () => (await fetch("/private")).status);
        const frame = page.frameLocator("iframe");
        stage = "initial";
        await page.goto(lab.reader);
        await page.getByText(/^anonymous/).waitFor();
        assert.equal(await guard(), 401);
        await page.getByLabel("草稿").fill("Blog draft");
        await page.locator("#login").click();
        stage = "cancel";
        await frame.getByRole("button", { name: "使用密码", exact: true }).waitFor();
        if (process.env.P0_SCREENSHOTS) await page.screenshot({ path: ".p0/embedded-sdk.png" });
        await frame.getByRole("button", { name: "关闭", exact: true }).press("Enter");
        await page.locator("iframe").waitFor({ state: "detached" });
        assert.equal(await guard(), 401);
        stage = "password";
        await page.locator("#login").click();
        await frame.getByRole("button", { name: "使用密码", exact: true }).press("Enter");
        await frame.getByLabel("邮箱或用户名").fill(person.email);
        await frame.locator("input[name=password]").fill(person.password);
        await frame.getByRole("button", { name: "登录", exact: true }).press("Enter");
        stage = "consent";
        await frame.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).waitFor();
        if (await frame.getByRole("switch", { name: "名称和头像" }).count())
          await frame.getByRole("switch", { name: "名称和头像" }).check();
        await frame.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).press("Enter");
        stage = "session";
        await page.getByText(/^authenticated/).waitFor();
        assert.equal(await guard(), 200);
        assert.equal(await page.getByLabel("草稿").inputValue(), "Blog draft");
        assert.equal(context.pages().length, 1);
        assert.equal(page.url(), lab.reader + "/");
        stage = "logout";
        await page.locator("#logout").click();
        await page.getByText(/^anonymous/).waitFor();
        assert.equal(await guard(), 401);
        console.log(
          "PASS source SDK + local standalone Authority, cross-site TLS, cancel, password, consent, draft, guard and logout",
        );
      } finally {
        await browser.close();
      }
    } finally {
      await lab.close();
    }
  } finally {
    await db.close();
  }
}
execute().catch((error) => {
  console.error(
    "SDK integration failed",
    stage,
    error.name,
    error.code ?? "",
    error.stack?.match(/sdk-embedded\.ts:\d+[:\d]*/)?.[0],
  );
  process.exitCode = 1;
});
