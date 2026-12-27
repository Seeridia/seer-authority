import assert from "node:assert/strict";
import { execFile, fork, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { once } from "node:events";
import { existsSync } from "node:fs";
import { cp, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { pathToFileURL } from "node:url";
import { promisify } from "node:util";
import { chromium, type Page } from "@playwright/test";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import {
  type Client,
  deployLabClients,
  type Person,
  registerClient,
  registerUser,
} from "../tests/support/fixtures";
import type { Lab } from "../tests/support/https";

const exec = promisify(execFile);
const cleanup = new AsyncDisposableStack();
const controller = new AbortController();
const { signal } = controller;
let phase = "standalone build check";

async function startSpring(root: string, lab: Lab, client: Client) {
  // Scope name resolution and trust to this JVM. The lab certificate covers both hosts.
  const hosts = join(root, "hosts");
  const trust = join(root, "trust.jks");
  await writeFile(hosts, `127.0.0.1 localhost ${new URL(lab.issuer).hostname}\n`);
  await exec(
    "keytool",
    [
      "-importcert",
      "-noprompt",
      "-file",
      lab.trustRoot,
      "-keystore",
      trust,
      "-storetype",
      "JKS",
      "-storepass",
      randomBytes(16).toString("hex"),
    ],
    { signal, timeout: 15000 },
  );

  const child = spawn(
    "java",
    [
      "-Dhttp.nonProxyHosts=*",
      `-Djava.io.tmpdir=${root}`,
      `-Djdk.net.hosts.file=${hosts}`,
      `-Djavax.net.ssl.trustStore=${trust}`,
      "-Djavax.net.ssl.trustStoreType=JKS",
      `-Dserver.port=${new URL(client.origin).port}`,
      "-Dserver.ssl.enabled=true",
      `-Dserver.ssl.certificate=${pathToFileURL(lab.trustRoot)}`,
      `-Dserver.ssl.certificate-private-key=${pathToFileURL(lab.testTlsKey)}`,
      "-jar",
      "target/standard-oidc.jar",
    ],
    {
      cwd: root,
      stdio: "ignore",
      env: {
        PATH: process.env.PATH,
        JAVA_HOME: process.env.JAVA_HOME,
        HOME: root,
        NODE_ENV: "test",
        SEER_ISSUER: lab.issuer,
        SEER_APP_URL: client.origin,
        SEER_CLIENT_ID: client.id,
        SEER_CLIENT_SECRET: client.secret,
      },
    },
  );
  const closed = new Promise<void>((resolve) => {
    child.once("error", () => resolve());
    child.once("close", () => resolve());
  });
  cleanup.defer(async () => {
    if (child.exitCode === null && !child.signalCode) child.kill("SIGTERM");
    const timer = setTimeout(() => child.kill("SIGKILL"), 5000);
    await closed;
    clearTimeout(timer);
  });
  assert.ok(child.pid);
  return child;
}

async function exercise(page: Page, lab: Lab, client: Client, person: Person) {
  const status = () => page.evaluate(async () => (await fetch("/me")).status);
  const login = page.getByRole("link", { name: "Sign in" });
  phase = "anonymous access";
  assert.equal(await status(), 401);
  phase = "authorization request";
  const [redirect] = await Promise.all([
    page.waitForRequest((req) => req.url().startsWith(`${lab.issuer}/oauth2/authorize?`)),
    login.click(),
  ]);
  const query = new URL(redirect.url()).searchParams;
  assert.equal(query.get("client_id"), client.id);
  assert.equal(query.get("redirect_uri"), client.callback);
  assert.equal(query.get("response_type"), "code");
  assert.deepEqual(query.get("scope")?.split(" ").sort(), ["openid", "profile"]);
  assert.ok(query.get("state") && query.get("nonce"));
  assert.match(query.get("code_challenge") ?? "", /^[\w-]{43}$/);
  assert.equal(query.get("code_challenge_method"), "S256");
  assert.ok(!query.has("client_secret") && !query.has("code_verifier"));

  phase = "login and consent";
  await page.waitForURL((url) => url.origin === lab.origin && url.pathname === "/sign-in");
  await page.getByRole("button", { name: "使用用户名和密码", exact: true }).click();
  await page.locator("#email").fill(person.email);
  await page.locator("#password").fill(person.password);
  await page.getByRole("button", { name: "登录", exact: true }).click();
  await page.waitForURL((url) => url.origin === lab.origin && url.pathname === "/consent");
  await page.getByRole("switch", { name: "名称和头像" }).check();
  const [callback] = await Promise.all([
    page.waitForRequest((req) => req.url().startsWith(`${client.callback}?`)),
    page.getByRole("button", { name: "允许并继续", exact: true }).click(),
  ]);
  phase = "authorization response";
  const params = new URL(callback.url()).searchParams;
  assert.ok(params.get("code"));
  assert.equal(params.get("state"), query.get("state"));
  assert.equal(params.get("iss"), lab.issuer);

  phase = "Spring token exchange and session";
  await page.waitForURL(`${client.origin}/`);
  await page.reload();
  await page.getByText(`Signed in as ${person.name}`, { exact: true }).waitFor();
  const me = await page.evaluate(async () => {
    const response = await fetch("/me");
    if (response.status !== 200) throw new Error("Protected endpoint denied");
    return response.json();
  });
  assert.deepEqual(me, { issuer: lab.issuer, subject: person.id });
  const session = (await page.context().cookies(client.origin)).find(
    (c) => c.name === "JSESSIONID",
  );
  assert.ok(session?.secure && session.httpOnly && session.sameSite === "Lax");

  phase = "local logout";
  await page.getByRole("button", { name: "Sign out" }).click();
  await login.waitFor();
  assert.equal(await status(), 401);
}

async function run() {
  assert.ok(existsSync(".next/standalone/server.js"), "Run npm run build first");
  const root = await mkdtemp(join(tmpdir(), "seer-spring-"));
  cleanup.defer(() => rm(root, { recursive: true, force: true }));
  phase = "Maven package";
  for (const name of ["pom.xml", "src"])
    await cp(join("examples/standard-oidc", name), join(root, name), { recursive: true });
  await exec("mvn", ["-B", "-ntp", "package"], { cwd: root, signal, timeout: 300000 });

  phase = "PostgreSQL and client registration";
  const { loopbackPort, testDatabase } = await import("../tests/support/postgres");
  const { laboratory } = await import("../tests/support/https");
  signal.throwIfAborted();
  const db = await testDatabase();
  cleanup.defer(db.close);
  await migrateDatabase(db.pool);
  const lab = await laboratory();
  cleanup.defer(lab.close);
  const secret = randomBytes(32).toString("hex");
  const server = createAuthority(db.pool, {
    origin: lab.origin,
    serviceOrigin: lab.serviceOrigin,
    secret,
  });
  const person = await registerUser(server, "spring");
  const site = new URL(lab.reader);
  site.port = String(await loopbackPort());
  const client = await registerClient(server, person, "reader", site.origin, undefined, {
    callbackPath: "/login/oauth2/code/seer",
  });
  phase = "standalone authority";
  await lab.start(db.url, secret, await deployLabClients(server, { spring: client }));

  // Observe only successful requests after the lab's own discovery probe.
  const handle = lab.handlers.get(lab.origin);
  assert.ok(handle);
  const pending = new Set([
    "GET /api/auth/.well-known/openid-configuration",
    "POST /api/auth/oauth2/token",
    "GET /api/auth/jwks",
    "GET /api/auth/oauth2/userinfo",
  ]);
  lab.handlers.set(lab.origin, async (req, res, url) => {
    res.once("finish", () => {
      if (res.statusCode !== 200) return;
      if (
        url.pathname === "/api/auth/oauth2/token" &&
        !req.headers.authorization?.startsWith("Basic ")
      )
        return;
      pending.delete(`${req.method} ${url.pathname}`);
    });
    await handle(req, res, url);
  });

  phase = "Spring startup and discovery";
  const spring = await startSpring(root, lab, client);
  const browser = await chromium.launch({
    args: lab.args,
    handleSIGINT: false,
    handleSIGTERM: false,
    channel:
      !existsSync(chromium.executablePath()) && existsSync("/Applications/Google Chrome.app")
        ? "chrome"
        : undefined,
  });
  cleanup.defer(() => browser.close());
  signal.addEventListener("abort", () => void browser.close(), { once: true });
  const page = await browser.newPage({ reducedMotion: "reduce" });
  page.setDefaultTimeout(15000);
  await page.route("**/*", (route) =>
    [client.origin, lab.origin].includes(new URL(route.request().url()).origin)
      ? route.continue()
      : route.abort(),
  );
  const deadline = Date.now() + 30000;
  while (true) {
    signal.throwIfAborted();
    assert.ok(spring.exitCode === null && !spring.signalCode && Date.now() < deadline);
    const response = await page.goto(client.origin, { timeout: 2000 }).catch(() => null);
    if (response?.ok()) break;
    await delay(200, undefined, { signal });
  }
  assert.ok(!pending.has("GET /api/auth/.well-known/openid-configuration"));
  await exercise(page, lab, client, person);
  phase = `provider checks (${[...pending].join(", ")})`;
  assert.equal(pending.size, 0);
}

// Keep Ctrl+C out of PostgreSQL's process group. A direct signal triggers its
// exit hook before the pool can drain. Closing IPC lets the lab unwind in order.
if (!process.argv.includes("--lab")) {
  const child = fork(new URL(import.meta.url), ["--lab"], { detached: true });
  const interrupt = () => {
    if (child.connected) child.disconnect();
  };
  process.once("SIGINT", interrupt);
  process.once("SIGTERM", interrupt);
  const [code] = await once(child, "exit");
  process.exitCode = code ?? 1;
} else {
  process.once("disconnect", () => controller.abort());
  try {
    try {
      if (!process.connected) throw new Error("Lab launcher disconnected");
      await run();
      signal.throwIfAborted();
      phase = "cleanup";
    } finally {
      await cleanup.disposeAsync();
    }
    console.log(
      "PASS Spring Security OIDC: discovery, state, nonce, S256, code, JWKS, UserInfo, session, logout",
    );
  } catch (error) {
    console.error("Standard OIDC failed during", phase, error instanceof Error ? error.name : "");
    process.exitCode = 1;
  } finally {
    process.channel?.unref();
  }
}
