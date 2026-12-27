import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { type BrowserContext, chromium, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { createAuthority } from "@/server/authority";
import { user } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { nodeHandler } from "../adapters/blog/node";
import {
  deployLabClients,
  type Person,
  registerClient,
  registerUser,
} from "../tests/support/fixtures";
import { type Lab, laboratory } from "../tests/support/https";
import { testDatabase } from "../tests/support/postgres";

const demo = process.argv.includes("--demo");
let phase = "SDK integrity";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
async function install(root: string) {
  const lines = (await readFile("tests/support/sdk.sha256", "utf8")).trim().split("\n");
  assert.equal(lines.length, 3);
  for (const line of lines) {
    const [, hash, name] =
      /^([a-f0-9]{64}) {2}((?:seeridia-authority(?:-server)?|seer-blog-lab)-0\.1\.0\.tgz)$/.exec(
        line,
      ) ?? [];
    if (!name || !hash) throw Error("Missing locked SDK");
    const fetchArchive = async () => {
      const resp = await fetch(
        `https://github.com/Seeridia/seer-sdk/releases/download/v0.1.0/${name}`,
        { signal: AbortSignal.timeout(60000) },
      );
      if (!resp.ok) throw Error("Release unavailable");
      return Buffer.from(await resp.arrayBuffer());
    };
    const buf = process.env.SEER_SDK_PACKAGES
      ? await readFile(join(process.env.SEER_SDK_PACKAGES, name))
      : await fetchArchive();
    if (createHash("sha256").update(buf).digest("hex") !== hash)
      throw Error("Release digest mismatch");
    const archive = join(root, name);
    await writeFile(archive, buf);
    const app = name.startsWith("seer-blog-lab-");
    const dir = app
      ? root
      : join(
          root,
          "node_modules",
          "@seeridia",
          name.includes("-server-") ? "authority-server" : "authority",
        );
    await mkdir(dir, { recursive: true });
    execFileSync("tar", ["-xzf", archive, "-C", dir, "--strip-components=1"], {
      stdio: "ignore",
    });
  }
  // The root lock already supplies the server SDK's exact openid-client version.
  return (await import(pathToFileURL(join(root, "host.mjs")).href)).createSite;
}
async function githubFixture(context: BrowserContext, lab: Lab) {
  // Both modes intercept the provider hop and the token exchange locally.
  await context.route("https://github.com/login/oauth/authorize**", (route) => {
    const query = new URL(route.request().url()).searchParams;
    const callback = new URL(query.get("redirect_uri") ?? "about:blank");
    const state = query.get("state"),
      challenge = query.get("code_challenge");
    if (
      callback.origin !== lab.origin ||
      callback.pathname !== "/api/v1/identity/github/callback" ||
      query.get("client_id") !== "loopback-fixture" ||
      !state ||
      !challenge ||
      query.get("code_challenge_method") !== "S256"
    )
      return route.abort();
    callback.searchParams.set("state", state);
    callback.searchParams.set("iss", "https://github.com/login/oauth");
    callback.searchParams.set("code", `8517.${challenge}`);
    return route.fulfill({ status: 302, headers: { location: callback.href } });
  });
}

async function expectStatus(page: Page, path: string, status: number) {
  const actual = await page.evaluate(async (endpoint) => (await fetch(endpoint)).status, path);
  assert.equal(actual, status);
}
async function exercise(context: BrowserContext, lab: Lab, person: Person) {
  const page = await context.newPage();
  await page.goto(lab.reader);
  await expectStatus(page, "/api/drafts", 401);
  const open = async (name: string) => {
    const [popup] = await Promise.all([context.waitForEvent("page"), button(page, name).click()]);
    return popup;
  };
  phase = "cancel";
  const first = await open("使用 SEER 登录");
  await first.waitForURL((url) => url.pathname === "/sign-in");
  await button(page, "取消").click();
  await page.getByText("已取消登录", { exact: true }).waitFor();
  await expectStatus(page, "/api/drafts", 401);
  phase = "standard login";
  await page.locator("textarea").fill("SSO draft");
  const popup = await open("使用 SEER 登录");
  await button(popup, "使用用户名和密码").click();
  await popup.locator("#email").fill(person.email);
  await popup.locator("#password").fill(person.password);
  await button(popup, "登录").click();
  await popup.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).waitFor();
  if (await popup.getByRole("switch", { name: "名称和头像" }).count())
    await popup.getByRole("switch", { name: "名称和头像" }).check();
  await button(popup, "允许并继续").click();
  phase = "session issued";
  await button(page, "退出此应用").waitFor();
  assert.equal(await page.locator("textarea").inputValue(), "SSO draft");
  phase = "owner";
  await button(page, "保存草稿").click();
  await page.getByText("已保存 · Saved").waitFor();
  const mismatch = await page.evaluate(async () => {
    const result = await fetch("/api/drafts", {
      method: "POST",
      headers: { "x-draft-owner": "user-from-another-tab" },
      body: "This draft must never be saved.",
    });
    return [
      result.status,
      (await result.json()).error,
      (await (await fetch("/api/drafts")).json()).items.length,
    ];
  });
  assert.deepEqual(mismatch, [409, "account_changed", 1]);
  const id = await page.evaluate(
    async () => (await (await fetch("/api/drafts")).json()).items[0].id,
  );
  await expectStatus(page, "/api/admin", 403);
  phase = "second relying party";
  const notes = await context.newPage();
  await notes.goto(lab.manager);
  await expectStatus(notes, "/api/drafts", 401);
  await button(notes, "在当前页面登录").click();
  await notes.waitForURL((url) => url.pathname === "/consent");
  await notes.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).waitFor();
  if (await notes.getByRole("switch", { name: "名称和头像" }).count())
    await notes.getByRole("switch", { name: "名称和头像" }).check();
  await button(notes, "允许并继续").click();
  await notes.waitForURL(`${lab.manager}/`);
  await button(notes, "退出此应用").waitFor();
  await expectStatus(notes, "/api/drafts", 200);
  await expectStatus(notes, `/api/drafts/${id}`, 404);
  phase = "local logout";
  await button(page, "退出此应用").click();
  await button(page, "使用 SEER 登录").waitFor();
  await expectStatus(page, "/api/drafts", 401);
  await expectStatus(notes, "/api/drafts", 200);
  console.log("PASS two apps, PKCE, cancellation, draft ownership, site logout, admin denied");
  await context.clearCookies();
  await page.reload();
  phase = "GitHub without email";
  const gh = await open("使用 GitHub 继续");
  await gh.waitForURL((url) => url.pathname === "/sign-in/github");
  await gh.locator("#username").fill("newreader");
  assert.equal(await gh.locator("input").count(), 1);
  await button(gh, "创建账户").click();
  await button(gh, "继续访问 Blog").click();
  await gh.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).waitFor();
  if (await gh.getByRole("switch", { name: "名称和头像" }).count())
    await gh.getByRole("switch", { name: "名称和头像" }).check();
  await button(gh, "允许并继续").click();
  await button(page, "退出此应用").waitFor();
  await expectStatus(page, `/api/drafts/${id}`, 404);
  await expectStatus(page, "/api/admin", 403);
  assert.ok(!(await page.content()).includes("github.seer.invalid"));
  console.log("PASS local GitHub fixture, username only, different user cannot read first draft");
}

async function run(root: string) {
  const createSite = await install(root);
  phase = "database";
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
      const person = await registerUser(authority, "lin");
      await authority.db
        .update(user)
        .set({ name: "林舟", username: "lin", displayUsername: "lin" })
        .where(eq(user.id, person.id));
      const make = (url: string) =>
        registerClient(authority, person, "reader", url, undefined, {
          callbackPath: "/auth/callback",
        });
      const blog = await make(lab.reader);
      const notes = await make(lab.manager);
      const bindings = await deployLabClients(authority, { blog, notes });
      phase = "authority startup";
      await lab.start(db.url, secret, {
        ...bindings,
        GITHUB_CLIENT_ID: "loopback-fixture",
        GITHUB_CLIENT_SECRET: randomBytes(24).toString("hex"),
      });
      for (const client of [blog, notes]) {
        const handler = createSite(
          {
            issuer: lab.issuer,
            appUrl: client.origin,
            clientId: client.id,
            clientSecret: client.secret,
            fetch: lab.transport,
          },
          { notes: client === notes, other: client === notes ? lab.reader : lab.manager },
        );
        lab.handlers.set(client.origin, nodeHandler(client.origin, handler));
      }
      phase = "browser";
      const browser = await chromium.launch({
        args: lab.args,
        headless: !demo,
        channel:
          !existsSync(chromium.executablePath()) && existsSync("/Applications/Google Chrome.app")
            ? "chrome"
            : undefined,
      });
      try {
        const ctx = await browser.newContext({
          viewport: { width: 390, height: 844 },
          reducedMotion: "reduce",
        });
        ctx.setDefaultTimeout(10000);
        await ctx.route("**/*", (route) =>
          [lab.reader, lab.manager, lab.origin].includes(new URL(route.request().url()).origin)
            ? route.continue()
            : route.abort(),
        );
        await githubFixture(ctx, lab);
        if (demo) {
          console.log("Blog", lab.reader, "Notes", lab.manager, "SEER", lab.origin);
          console.log(
            "Only the opened browser is connected. GitHub is simulated. Use the prefilled test identity. Close this browser to clean up.",
          );
          ctx.on("page", (p) =>
            p.on("framenavigated", async (f) => {
              if (f !== p.mainFrame() || !f.url().startsWith(`${lab.origin}/sign-in?`)) return;
              try {
                await p.locator("#email").fill(person.email);
                await p.locator("#password").fill(person.password);
              } catch {}
            }),
          );
          const page = await ctx.newPage();
          await page.goto(lab.reader);
          await new Promise<void>((done) => browser.once("disconnected", () => done()));
        } else {
          ctx.on("response", (res) => {
            if (res.status() >= 400 && process.env.SEER_LAB_TRACE === "1")
              console.log(
                "HTTP",
                res.status(),
                new URL(res.url()).pathname.split("/").slice(0, 3).join("/"),
              );
          });
          await exercise(ctx, lab, person);
        }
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
await mkdir(".state", { recursive: true, mode: 0o700 });
const root = await mkdtemp(resolve(".state/sdk-"));
try {
  await run(root);
} catch (e) {
  console.error("SSO lab failed during", phase, e instanceof Error ? e.name : "");
  process.exitCode = 1;
} finally {
  await rm(root, { recursive: true, force: true });
}
