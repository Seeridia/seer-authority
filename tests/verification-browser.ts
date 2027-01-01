// Run explicitly with tsx tests/verification-browser.ts against an existing
// standalone build. All identities, keys, TLS and database state are disposable.
import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { createServer } from "node:https";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, expect, type Page } from "@playwright/test";
import { tokenPattern } from "@/lib/management";
import { published } from "@/server/access/rules";
import { catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { authorityAdmin, publishedAccess } from "@/server/db/schema";
import {
  securityKey,
  verificationPreference,
  verificationSettings,
} from "@/server/db/verification-schema";
import { adminAlias, classify, webauthnOrigins } from "../ops/gateway.mjs";
import { deployLabClients, registerClient, registerUser } from "./support/fixtures";
import { laboratory } from "./support/https";
import { testDatabase } from "./support/postgres";
import { relyingParty } from "./support/protocol";

let phase = "lab startup";
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });
const mark = (name: string) => {
  phase = name;
};
const events: string[] = [];
async function run() {
  assert.ok(existsSync(".next/standalone/server.js"));
  const pg = await testDatabase();
  try {
    await migrateDatabase(pg.pool);
    const lab = await laboratory();
    try {
      const { origin, reader, manager, adminOrigin } = lab;
      const secret = randomBytes(32).toString("hex");
      const ingress = randomBytes(32).toString("hex");
      const callbacks = JSON.stringify({ blog: [`${reader}/callback`] });
      const server = createAuthority(pg.pool, {
        origin,
        secret,
        frameOrigin: manager,
        adminOrigin,
        privateIngressKey: ingress,
        catalog: catalog(callbacks),
      });
      const db = server.db;
      const member = await registerUser(server, "browserkey", { totp: true });
      const totp = member.totp;
      assert.ok(totp);
      // Use each allowed TOTP time step at most once, including when the UI
      // finishes several flows inside one 30-second period.
      let usedStep = 0;
      const nextCode = async (device = totp) => {
        while (true) {
          const now = Date.now();
          const step = Math.floor(now / 30_000);
          const next = Math.max(usedStep + 1, step - (now % 30_000 < 20_000 ? 1 : 0));
          if (next <= step + 1) {
            usedStep = next;
            return device.generate({ timestamp: next * 30_000 });
          }
          await delay((step + 1) * 30_000 - now + 10);
        }
      };
      await db.insert(authorityAdmin).values({ userId: member.id });
      const owner = await registerUser(server, "labowner");
      const client = await registerClient(server, owner, "reader", reader);
      await deployLabClients(server, { blog: client });
      await db.insert(publishedAccess).values({
        version: (await published(db)).version + 1,
        actor: owner.id,
        document: {
          sets: [],
          rules: [],
          apps: [
            {
              minutes: 60,
              clientId: client.id,
              origins: [reader],
              privateNetwork: false,
              mfa: false,
              fallback: true,
              order: [],
            },
          ],
        },
      });
      const gateway = lab.handlers.get(origin);
      assert.ok(gateway);
      lab.handlers.set(manager, gateway);
      lab.handlers.set(reader, async (_req, res, url) => {
        if (url.pathname === "/") {
          res.writeHead(200, { "content-type": "text/html; charset=utf-8" });
          res.end("<!doctype html><body></body>");
          return;
        }
        res.writeHead(url.pathname === "/callback" ? 200 : 404, { "content-type": "text/plain" });
        res.end();
      });
      await lab.start(pg.url, secret, {
        SEER_FRAME_ORIGIN: manager,
        SEER_ADMIN_ORIGIN: adminOrigin,
        SEER_PRIVATE_INGRESS_KEY: ingress,
        SEER_ALLOWED_CALLBACKS: callbacks,
      });
      lab.privateIngress(ingress);
      const issuerHost = new URL(origin).host;
      lab.handlers.set(adminOrigin, async (req, res, url) => {
        const route = classify("private", req.method, req.url);
        if (!adminAlias("private", issuerHost, url.host, route, adminOrigin)) {
          res.writeHead(404).end();
          return;
        }
        // Match the edge: preserve the browser Origin and forward only a canonical Host.
        if (route === "admin") req.headers["x-seer-admin-origin"] = adminOrigin;
        url.host = issuerHost;
        await gateway(req, res, url);
      });
      const rp = await relyingParty(lab.issuer, client, lab.transport);
      rp.config.timeout = 20;
      // Browsers discover related origins on the RP's default HTTPS port,
      // independently of the random port serving the lab. Only this browser
      // maps that request to our ephemeral loopback listener.
      const issuer = new URL(origin).hostname;
      const origins = webauthnOrigins("private", issuer, manager, undefined, adminOrigin);
      assert.ok(origins.includes(adminOrigin) && origins.includes(manager));
      assert.ok(
        !webauthnOrigins("public", issuer, manager, undefined, adminOrigin).includes(adminOrigin),
      );
      let discoveries = 0;
      await using discovery = createServer(
        {
          cert: readFileSync(lab.trustRoot),
          key: readFileSync(lab.testTlsKey),
        },
        (req, res) => {
          if (
            req.method !== "GET" ||
            req.headers.host !== issuer ||
            req.url !== "/.well-known/webauthn"
          ) {
            res.writeHead(404).end();
            return;
          }
          discoveries++;
          res.writeHead(200, { "content-type": "application/json", "cache-control": "no-store" });
          res.end(JSON.stringify({ origins }));
        },
      );
      await new Promise<void>((done, reject) =>
        discovery.once("error", reject).listen(0, "127.0.0.1", done),
      );
      const address = discovery.address();
      assert.ok(address && typeof address === "object");
      const browser = await chromium.launch({
        channel: existsSync(chromium.executablePath()) ? undefined : "chrome",
        args: lab.args.map((arg) =>
          arg.replace(
            "--host-resolver-rules=",
            `--host-resolver-rules=MAP ${issuer}:443 127.0.0.1:${address.port},`,
          ),
        ),
        headless: true,
      });
      try {
        const context = await browser.newContext({
          reducedMotion: "reduce",
          viewport: { width: 1360, height: 940 },
        });
        await context.route("**/*", (route) =>
          [origin, reader, manager, adminOrigin].includes(new URL(route.request().url()).origin)
            ? route.continue()
            : route.abort(),
        );
        const page = await context.newPage();
        page.setDefaultTimeout(20000);
        const cdp = await context.newCDPSession(page);
        await cdp.send("WebAuthn.enable");
        const { authenticatorId } = await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            transport: "usb",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        });
        const presence = (enabled: boolean) =>
          cdp.send("WebAuthn.setAutomaticPresenceSimulation", { authenticatorId, enabled });
        const errors: string[] = [];
        page.on("pageerror", (e) => errors.push(e.name));
        page.on("response", (res) => {
          const path = new URL(res.url()).pathname;
          if (path.startsWith("/api/v1/") && !path.includes("seer_pat_"))
            events.push([res.request().method(), path, res.status()].join(" "));
        });
        const click = (name: string) => button(page, name).click();
        const keyRow = page.getByRole("button", { name: /^安全密钥/ });
        const dialog = page.getByRole("dialog");
        // The read-only panel triggers are server rendered before hydration.
        // Retry opening a panel only. Never retry a proof or mutation.
        const openPanel = async (trigger: typeof keyRow) => {
          await page.waitForLoadState("load");
          await expect(async () => {
            if (!(await dialog.isVisible())) await trigger.click({ timeout: 1500 });
            await dialog.waitFor({ state: "visible", timeout: 1000 });
          }).toPass({ timeout: 20000 });
        };
        const submit = async (name: string, path: string, status = 200) => {
          const [result] = await Promise.all([
            page.waitForResponse(
              (r) => r.url() === `${origin}/api/v1/${path}` && r.request().method() !== "GET",
            ),
            click(name),
          ]);
          assert.equal(result.status(), status);
        };
        const password = async (url = `${origin}/sign-in`, who = member) => {
          await context.clearCookies();
          await page.goto(url);
          await click("使用用户名和密码");
          await page.locator("#email").fill(who.email);
          await page.locator("#password").fill(who.password);
          await click("登录");
        };
        const stored = async () =>
          (await db.select({ counter: securityKey.counter }).from(securityKey))[0];
        const selected = async () =>
          (
            await db.select({ method: verificationPreference.method }).from(verificationPreference)
          )[0]?.method ?? "Default";
        const choice = (value: string) =>
          dialog
            .locator("label")
            .filter({ has: page.locator(`input[value="${value}"]`) })
            .click();
        const expectKeyPrompt = async () => {
          await button(page, "改用一次性密码").waitFor();
          await page.locator(".verification-key:visible").waitFor();
        };
        mark("OTP login");
        await password();
        await page.locator("#code").fill(await nextCode());
        await submit("验证", "identity/complete-login");
        await page.waitForURL(`${origin}/account/overview`);
        mark("register CTAP2 USB credential");
        await page.goto(`${origin}/account/security`);
        await openPanel(keyRow);
        await page.locator("#security-key-name").fill("USB lab");
        await click("添加安全密钥");
        await page.locator("#proof-pw").fill(member.password);
        await page.locator("#proof-code").fill(await nextCode());
        await submit("验证并继续", "identity/factor/register");
        await expect(keyRow).toContainText("USB lab");
        const first = await stored();
        assert.ok(first);
        console.log("PASS OTP login and external USB key registration");
        mark("preserve bound factors while temporarily locked");
        const freeze = async (locked: boolean) =>
          pg.pool.query("UPDATE access_principal SET retry_at=$1 WHERE user_id=$2", [
            locked ? new Date(Date.now() + 60000) : null,
            member.id,
          ]);
        await freeze(true);
        await page.reload();
        for (const entry of [keyRow, button(page, "更改首选方式")]) {
          await openPanel(entry);
          await expect(dialog.getByText("暂时没有可用的验证方式")).toBeVisible();
          // Base UI renders this anchor with role="button".
          const recovery = dialog.locator("a").filter({ hasText: /^使用恢复码$/ });
          await expect(recovery).toBeVisible();
          await expect(recovery).toHaveAttribute("href", "/recover");
          await expect(dialog.getByRole("button", { name: "移除" })).toHaveCount(0);
          await page.keyboard.press("Escape");
          await dialog.waitFor({ state: "hidden" });
        }
        await freeze(false);
        await page.reload();
        mark("switch and cancel pending WebAuthn");
        await openPanel(button(page, "更改首选方式"));
        await choice("SecurityKey");
        await dialog.getByRole("button", { name: "保存", exact: true }).click();
        await page.locator("#proof-code").waitFor();
        await click("改用安全密钥");
        await expectKeyPrompt();
        await page.locator("#proof-pw").fill(member.password);
        await presence(false);
        await submit("验证并保存", "identity/factor/options");
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
        await expect(dialog.locator('input[value="SecurityKey"]')).toBeChecked();
        assert.equal(await selected(), "Default");
        assert.equal((await stored())?.counter, first.counter);
        await presence(true);
        mark("save preferred factor");
        await dialog.getByRole("button", { name: "保存", exact: true }).click();
        await click("改用安全密钥");
        await page.locator("#proof-pw").fill(member.password);
        await submit("验证并保存", "identity/factor/preference");
        await page.getByText(/优先使用安全密钥/).waitFor();
        assert.equal(await selected(), "SecurityKey");
        assert.ok(((await stored())?.counter ?? 0) > first.counter);
        console.log("PASS cancellation keeps the draft, fresh assertion saves the preference");
        mark("preferred key login with temporary OTP switch");
        await password();
        await expectKeyPrompt();
        await click("改用一次性密码");
        await page.locator("#code").waitFor();
        await click("改用安全密钥");
        await submit("验证", "identity/complete-login");
        await page.waitForURL(`${origin}/account/overview`);
        assert.equal(await selected(), "SecurityKey");
        console.log("PASS security key login after switching to OTP and back");
        mark("administrator gate and default step-up");
        await page.goto(`${origin}/admin/settings`);
        await expectKeyPrompt();
        await click("改用一次性密码");
        await page.locator("#one-time").fill(await nextCode());
        await submit("进入管理控制台", "admin/session");
        assert.equal(await selected(), "SecurityKey");
        for (const action of ["methods", "options"]) {
          mark("step-up " + action + " rejects a changed session");
          await click("设置默认方式");
          await choice("SecurityKey");
          const reject = async (route: import("@playwright/test").Route) => {
            if (route.request().postDataJSON().action !== action) return route.continue();
            await route.fulfill({ status: 403, json: { code: "admin_session_changed" } });
          };
          const step = "**/api/v1/step-up/verify";
          await page.route(step, reject);
          await submit("保存设置", "admin/verification", 403);
          if (action === "options") {
            await expectKeyPrompt();
            await click("验证并保存");
          }
          await page.getByRole("heading", { name: "管理会话已切换" }).waitFor();
          assert.equal(await page.locator(".adm-dialog, .ws-sidebar, .adm-page").count(), 0);
          await page.unroute(step, reject);
          await click("刷新页面");
          await button(page, "设置默认方式").waitFor();
        }
        mark("administrator gate and default step-up");
        await click("设置默认方式");
        await choice("SecurityKey");
        await submit("保存设置", "admin/verification", 403);
        await expectKeyPrompt();
        await submit("验证并保存", "admin/verification");
        assert.equal(
          (await db.select().from(verificationSettings))[0]?.platformDefault,
          "SecurityKey",
        );
        assert.ok(events.includes("POST /api/v1/step-up/verify 204"));
        console.log("PASS temporary console OTP, fresh key step-up and versioned platform default");
        mark("personal OTP override and inherited platform default");
        await page.goto(`${origin}/account/security`);
        for (const preference of ["OTP", "Default"]) {
          await openPanel(button(page, "更改首选方式"));
          await choice(preference);
          await dialog.getByRole("button", { name: "保存", exact: true }).click();
          if (preference === "Default") {
            await page.locator("#proof-code").waitFor();
            await click("改用安全密钥");
          }
          await expectKeyPrompt();
          await page.locator("#proof-pw").fill(member.password);
          await submit("验证并保存", "identity/factor/preference");
          await page
            .getByText(
              preference === "OTP" ? /优先使用一次性密码/ : /跟随平台设置，当前首选安全密钥/,
            )
            .waitFor();
          assert.equal(await selected(), preference);
        }
        console.log("PASS explicit OTP and inherited key default");
        mark("standalone administrator login");
        await context.clearCookies();
        await page.goto(`${origin}/admin/settings`);
        await page.locator("#admin-identifier").fill(member.email);
        await page.locator("#admin-password").fill(member.password);
        await click("继续验证");
        await expectKeyPrompt();
        await click("进入管理控制台");
        await button(page, "设置默认方式").waitFor();
        console.log("PASS standalone administrator key login");
        mark("private alias administrator login with issuer credential");
        const aliasApi = `${adminOrigin}/api/v1/`;
        const tokenUrl = `${aliasApi}admin/tokens`;
        const tokenName = "Alias CTAP2";
        const tokenStatuses: number[] = [];
        let leaked = false;
        // The list may display a masked suffix, never a full token.
        const pat = new RegExp(tokenPattern.source.slice(1, -1));
        page.on("request", (req) => {
          if (
            pat.test(req.url()) ||
            pat.test(req.postData() ?? "") ||
            pat.test(JSON.stringify(req.headers()))
          )
            leaked = true;
        });
        page.on("console", (message) => {
          if (pat.test(message.text())) leaked = true;
        });
        page.on("response", (res) => {
          if (res.url() === tokenUrl && res.request().method() === "POST")
            tokenStatuses.push(res.status());
        });
        const aliasResponse = (path: string, kind: "options" | "assertion") =>
          page.waitForResponse((res) => {
            const request = res.request();
            if (res.url() !== aliasApi + path || request.method() !== "POST") return false;
            const body = request.postDataJSON();
            return kind === "options" ? body.action === "options" : !!body.securityKey;
          });
        const assertAliasKey = async (path: string, label: string, status: number) => {
          const before = await stored();
          const [prepared, verified] = await Promise.all([
            aliasResponse(path, "options"),
            aliasResponse(path, "assertion"),
            click(label),
          ]);
          assert.equal(prepared.status(), 200);
          const { id, options } = await prepared.json();
          assert.equal(options.rpId, issuer);
          assert.equal(await verified.request().headerValue("origin"), adminOrigin);
          const proof = verified.request().postDataJSON();
          assert.ok(proof.securityKey.id === id && !("code" in proof));
          const { clientDataJSON } = proof.securityKey.response.response;
          const client = JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8"));
          assert.ok(client.type === "webauthn.get" && client.challenge === options.challenge);
          assert.equal(client.origin, adminOrigin);
          assert.ok(!client.crossOrigin && client.topOrigin === undefined);
          assert.equal(verified.status(), status);
          assert.ok(before && ((await stored())?.counter ?? 0) > before.counter);
          return id;
        };
        const priorDiscoveries = discoveries;
        await context.clearCookies();
        await page.goto(`${adminOrigin}/admin/settings`);
        const returns = await page
          .locator('a[href$="/account/overview"]')
          .evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href));
        assert.ok(
          returns.length > 0 && returns.every((target) => target === origin + "/account/overview"),
        );
        await page.locator("#admin-identifier").fill(member.email);
        await page.locator("#admin-password").fill(member.password);
        await click("继续验证");
        await expectKeyPrompt();
        await assertAliasKey("admin/session/verify", "进入管理控制台", 200);
        await button(page, "设置默认方式").waitFor();
        assert.equal(new URL(page.url()).origin, adminOrigin);
        const securityLink = page.getByRole("link", { name: "管理登录方式" });
        await expect(securityLink).toHaveAttribute("href", origin + "/account/security");
        assert.ok(discoveries > priorDiscoveries);
        console.log("PASS independent private administrator login with the issuer key");
        mark("private alias PAT cancellation and OTP switch");
        await page.goto(`${adminOrigin}/admin/tokens/new`);
        await page.locator("#pat-name").fill(tokenName);
        await click("创建令牌");
        await expectKeyPrompt();
        const beforeCancel = await stored();
        const beforePrompt = discoveries;
        await presence(false);
        const [cancelled] = await Promise.all([
          aliasResponse("step-up/verify", "options"),
          click("验证并创建"),
        ]);
        assert.equal(cancelled.status(), 200);
        const cancelledId = (await cancelled.json()).id;
        // Wait for the real browser ceremony, not just the options response.
        await expect.poll(() => discoveries).toBeGreaterThan(beforePrompt);
        await dialog.getByRole("button", { name: "取消", exact: true }).click();
        await dialog.waitFor({ state: "hidden" });
        await presence(true);
        await expect(page.locator("#pat-name")).toBeEnabled();
        await expect(page.locator("#pat-name")).toHaveValue(tokenName);
        assert.equal((await stored())?.counter, beforeCancel?.counter);
        assert.deepEqual(tokenStatuses, [403]);
        await click("创建令牌");
        await expectKeyPrompt();
        await click("改用一次性密码");
        await page.locator("#one-time").fill("123");
        await click("改用安全密钥");
        await expectKeyPrompt();
        mark("private alias PAT step-up and one-time display");
        const [newId, issued] = await Promise.all([
          assertAliasKey("step-up/verify", "验证并创建", 204),
          page.waitForResponse(
            (res) => res.url() === tokenUrl && res.request().method() === "POST",
          ),
        ]);
        assert.ok(newId && newId !== cancelledId);
        assert.equal(issued.status(), 201);
        await page.getByRole("heading", { name: "令牌已创建", exact: true }).first().waitFor();
        // Keep the one-time value inside the page. Never return it to Node or assertion output.
        assert.ok(
          await page.locator(".pat-code code").evaluate((element, pattern) => {
            const value = element.textContent ?? "";
            return (
              new RegExp(pattern).test(value) &&
              !JSON.stringify([
                location.href,
                history.state,
                sessionStorage,
                localStorage,
                document.cookie,
              ]).includes(value)
            );
          }, tokenPattern.source),
        );
        const [listed] = await Promise.all([
          page.waitForResponse((res) => res.url() === tokenUrl && res.request().method() === "GET"),
          page.getByRole("link", { name: "我已保存，返回列表" }).click(),
        ]);
        assert.equal(listed.status(), 200);
        assert.ok(!pat.test(await listed.text()));
        await expect(page.locator(".pat-entry").filter({ hasText: tokenName })).toHaveCount(1);
        assert.ok(
          await page.evaluate(
            (pattern) =>
              !new RegExp(pattern).test(
                JSON.stringify([
                  document.body.textContent,
                  location.href,
                  history.state,
                  sessionStorage,
                  localStorage,
                  document.cookie,
                ]),
              ),
            pat.source,
          ),
        );
        assert.deepEqual(tokenStatuses, [403, 403, 201]);
        assert.equal(leaked, false);
        assert.equal(await selected(), "Default");
        console.log(
          "PASS private alias cancelled key, restored draft, OTP switch and one PAT without disclosure",
        );
        mark("OAuth password and security key");
        const start = await rp.begin();
        await password(start.url.href);
        await expectKeyPrompt();
        await submit("验证", "interaction");
        await click("允许并继续");
        await page.waitForURL((url) => url.origin === reader && url.pathname === "/callback");
        mark("OAuth callback and code exchange");
        assert.equal((await rp.redeem(new URL(page.url()), start.checks)).claims.sub, member.id);
        console.log("PASS OAuth key login, consent and code exchange");
        async function mount(embedded: Awaited<ReturnType<typeof rp.begin>>, allowKey: boolean) {
          await page.goto(reader);
          await page.evaluate(
            ({ src, allowKey }) => {
              const frame = document.createElement("iframe");
              frame.width = "540";
              frame.height = "800";
              frame.sandbox.add("allow-forms", "allow-scripts", "allow-same-origin");
              if (allowKey) frame.allow = "publickey-credentials-get";
              frame.src = src;
              document.body.append(frame);
            },
            { src: `${manager}/api/v1/frame${embedded.url.search}`, allowKey },
          );
          const frame = page.frameLocator("iframe");
          const control = (name: string) => frame.getByRole("button", { name, exact: true });
          return { frame, control };
        }
        for (const allowKey of [false, true]) {
          mark(allowKey ? "iframe key login" : "iframe OTP fallback without delegation");
          await context.clearCookies({ domain: new URL(manager).hostname });
          const embedded = await rp.begin();
          const { frame, control } = await mount(embedded, allowKey);
          if (!allowKey) await expect(control("使用通行密钥")).toHaveCount(0);
          await control("使用密码").press("Enter");
          await frame.getByLabel("邮箱或用户名").fill(member.email);
          await frame.locator("input[name=password]").fill(member.password);
          await control("登录").press("Enter");
          const method = frame.locator(".factor-method strong");
          if (!allowKey) {
            await expect(method).toHaveText("一次性密码");
            assert.equal(await control("改用安全密钥").count(), 0);
            continue;
          }
          await expect(method).toHaveText("安全密钥");
          await control("改用一次性密码").press("Enter");
          await control("改用安全密钥").press("Enter");
          const before = await stored();
          const beforeFrameDiscovery = discoveries;
          await control("验证").click();
          mark("embedded consent");
          const approve = frame.getByRole("button", { name: /^(允许并继续|继续登录)$/ });
          const [callback] = await Promise.all([
            page.waitForRequest(
              (req) =>
                new URL(req.url()).origin === reader && new URL(req.url()).pathname === "/callback",
            ),
            approve.press("Enter"),
          ]);
          assert.ok(discoveries > beforeFrameDiscovery);
          assert.ok(before && ((await stored())?.counter ?? 0) > before.counter);
          assert.equal(
            (await rp.redeem(new URL(callback.url()), embedded.checks)).claims.sub,
            member.id,
          );
          assert.equal(page.url(), `${reader}/`);
          console.log(
            "PASS iframe OTP-only fallback, delegated key, signed parent and code exchange",
          );
        }
        mark("remove key with current preference and confirm OTP fallback");
        await page.goto(`${origin}/account/security`);
        await openPanel(keyRow);
        await click("移除");
        await click("确认移除");
        await expectKeyPrompt();
        await page.locator("#proof-pw").fill(member.password);
        await submit("验证并移除", "identity/factor/remove");
        await expect(keyRow).not.toContainText("USB lab");
        assert.equal(await stored(), undefined);
        assert.equal(await selected(), "Default");
        await password();
        await page.locator("#code").waitFor();
        assert.equal(await button(page, "改用安全密钥").count(), 0);
        await page.locator("#code").fill(await nextCode());
        await submit("验证", "identity/complete-login");
        await page.waitForURL(`${origin}/account/overview`);
        assert.deepEqual(errors, []);
        console.log("PASS verified removal and OTP-only fallback on next login");
        mark("register resident credential");
        await cdp.send("WebAuthn.removeVirtualAuthenticator", { authenticatorId });
        await cdp.send("WebAuthn.addVirtualAuthenticator", {
          options: {
            protocol: "ctap2",
            transport: "internal",
            hasResidentKey: true,
            hasUserVerification: true,
            isUserVerified: true,
            automaticPresenceSimulation: true,
          },
        });
        const second = await registerUser(server, "residentreader", { totp: true });
        assert.ok(second.totp);
        usedStep = Math.floor(Date.now() / 30000) - 1;
        await password(undefined, second);
        await page.locator("#code").fill(await nextCode(second.totp));
        await submit("验证", "identity/complete-login");
        await page.waitForURL(origin + "/account/overview");
        await page.goto(origin + "/account/security");
        await openPanel(page.getByRole("button", { name: /^通行密钥/ }));
        await page.locator("#key-name").fill("Test laptop");
        await click("继续");
        await page.locator("#proof-pw").fill(second.password);
        await page.locator("#proof-code").fill(await nextCode(second.totp));
        await submit("验证并继续", "identity/passkey/register", 201);
        mark("iframe passkey authentication");
        await context.clearCookies();
        const attempt = await rp.begin();
        const { frame, control } = await mount(attempt, true);
        await control("使用通行密钥").click();
        await frame.locator("input[name=code]").fill(await nextCode(second.totp));
        await control("验证").press("Enter");
        mark("iframe passkey callback");
        const [response] = await Promise.all([
          page.waitForRequest((r) => r.url().startsWith(reader + "/callback?")),
          frame.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).press("Enter"),
        ]);
        assert.equal(
          (await rp.redeem(new URL(response.url()), attempt.checks)).claims.sub,
          second.id,
        );
        assert.equal(page.url(), reader + "/");
        assert.deepEqual(errors, []);
        console.log(
          "PASS resident passkey and OTP inside the delegated frame, without top-level navigation",
        );
      } finally {
        await browser.close();
      }
    } finally {
      await lab.close();
    }
  } finally {
    await pg.close();
  }
}

run().catch((error) => {
  const location =
    error instanceof Error
      ? error.stack?.match(/verification-browser\.ts:\d+:\d+/)?.[0]
      : undefined;
  console.error(
    "FAIL",
    phase,
    error instanceof Error ? error.name : "unknown",
    location,
    typeof error?.code === "string" && /^[A-Z_]+$/.test(error.code) ? error.code : undefined,
    events.slice(-8),
  );
  process.exitCode = 1;
});
