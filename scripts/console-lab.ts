import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium, type Page } from "@playwright/test";
import { eq } from "drizzle-orm";
import { record } from "../src/server/admin/audit";
import { catalog } from "../src/server/admin/catalog";
import { deliverCredentials } from "../src/server/admin/delivery";
import { createAuthority } from "../src/server/authority";
import { oauthClient, oauthConsent, user } from "../src/server/db/auth-schema";
import { migrateDatabase } from "../src/server/db/migrate";
import {
  authorityAdmin,
  clientPolicy,
  directoryGroup,
  operation,
  outbox,
} from "../src/server/db/schema";
import { bindFixtureClient, registerClient, registerUser } from "../tests/support/fixtures";
import { interceptGoogle, interceptGoogleTest } from "../tests/support/google-browser";
import { laboratory } from "../tests/support/https";
import { testDatabase } from "../tests/support/postgres";

const demo = process.argv.includes("--demo");
let phase = "setup";
function mark(name: string) {
  phase = name;
}
const button = (p: Page, name: string) => p.getByRole("button", { name, exact: true });
// Placeholders share the layout classes. Wait for real content before checking links or capturing a view.
function waitForContent(page: Page, selector: string) {
  return page.locator(`${selector}:not(.sk-region *)`).filter({ visible: true }).first().waitFor();
}
async function capture(page: Page, name: string) {
  await page.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all(Array.from(document.images).map((img) => img.decode().catch(() => null)));
  });
  const layout = await page.evaluate(() => ({
    page: document.documentElement.scrollWidth <= innerWidth + 1,
    table: Array.from(
      document.querySelectorAll(
        "[data-slot=table-container],.adm-dialog,.adm-card,.adm-row,.adm-table-box",
      ),
    ).every((node) => node.scrollWidth <= node.clientWidth + 2),
    secrets:
      !!document.querySelector("input[type=password],img[src^='data:'],ol code") ||
      Array.from(
        document.querySelectorAll<HTMLInputElement>("input[autocomplete=one-time-code]"),
      ).some((el) => !!el.value),
  }));
  assert.deepEqual(layout, { page: true, table: true, secrets: false });
  if (process.env.P0_SCREENSHOTS === "1")
    await page.screenshot({ path: `.p0/p3-${name}.png`, fullPage: true, animations: "disabled" });
}
async function checkProofLayout(page: Page) {
  const field = page.getByRole("dialog", { name: "确认身份" }).locator("#one-time");
  await field.waitFor();
  assert.equal(await button(page, "改用安全密钥").count(), 0);
  const original = page.viewportSize();
  assert.ok(original);
  for (const width of [390, 360]) {
    mark(`confirmation OTP at ${width}px`);
    await page.setViewportSize({ width, height: 844 });
    await capture(page, `confirm-${width}`);
    // The transparent native input must fit the six visible slots too.
    const fits = await field.evaluate((input) => {
      const box = input.getBoundingClientRect();
      const group = input.closest(".auth-code")?.querySelector('[data-slot="input-otp-group"]');
      const slots = group?.getBoundingClientRect();
      return (
        slots &&
        slots.width > 0 &&
        Math.abs(box.left - slots.left) < 1 &&
        Math.abs(box.right - slots.right) < 1
      );
    });
    assert.ok(fits);
  }
  await page.setViewportSize(original);
}
async function main() {
  const test = await testDatabase();
  try {
    await migrateDatabase(test.pool);
    const lab = await laboratory();
    try {
      const { origin } = lab;
      const secret = randomBytes(32).toString("hex");
      const ingress = randomBytes(32).toString("hex");
      const examples = {
        board: {
          name: "Board",
          callbacks: ["https://board.example.test/auth/callback"],
          scopes: ["openid", "profile", "email", "groups"],
          purpose: "admin",
          group: "board-owners",
          private: true,
          listed: true,
        },
        reports: {
          name: "Reports",
          callbacks: ["https://reports.example.test/auth/callback"],
          scopes: ["openid"],
          purpose: "admin",
          group: "report-managers",
          private: false,
          listed: true,
        },
        blog: {
          name: "Blog",
          callbacks: ["https://blog.example.test/callback"],
          scopes: ["openid", "profile", "email"],
          purpose: "reader",
          group: null,
          private: false,
          listed: true,
        },
        studio: {
          name: "Blog 管理",
          callbacks: ["https://admin.blog.example.test/callback"],
          scopes: ["openid", "profile", "email"],
          purpose: "admin",
          group: "editors",
          private: true,
          listed: true,
        },
      };
      const callbacks = JSON.stringify(examples);
      const policy = catalog(callbacks);
      const authority = createAuthority(test.pool, {
        secret,
        origin,
        privateIngressKey: ingress,
        catalog: policy,
      });
      const db = authority.db;
      const op = await registerUser(authority, "workspace", {
        totp: true,
        group: "report-managers",
      });
      await authority.setMembership(op.id, "board-owners", true);
      const target = await registerUser(authority, "contributor");
      await db.insert(authorityAdmin).values({ userId: op.id });
      await db
        .update(user)
        .set({ name: "林知远", username: "workspace", displayUsername: "workspace" })
        .where(eq(user.id, op.id));
      await db
        .update(user)
        .set({ name: "周明月", username: "contributor", displayUsername: "contributor" })
        .where(eq(user.id, target.id));
      await db.insert(directoryGroup).values([
        { key: "board-owners", name: "维护组" },
        { key: "report-managers", name: "分析组" },
        { key: "editors", name: "博客编辑组" },
      ]);
      const members = [
        ["陈澈", "chen_che"],
        ["顾一", "guyi"],
        ["吴悠", "wuyou"],
        ["萧然", "xiaoran"],
        ["宋晨", "song_chen"],
        ["苏雨", "suyu"],
      ] as const;
      for (const [index, [name, handle]] of members.entries()) {
        const person = await registerUser(authority, handle);
        await db
          .update(user)
          .set({ name, username: person.name, displayUsername: person.name })
          .where(eq(user.id, person.id));
        const group = ["board-owners", "report-managers", "editors"][index % 3];
        assert.ok(group);
        await authority.setMembership(person.id, group, true);
        if (index === 4) await db.insert(authorityAdmin).values({ userId: person.id });
      }
      for (const [key, config] of Object.entries(policy)) {
        const uri = config.callbacks[0];
        assert.ok(uri);
        const client = await registerClient(
          authority,
          target,
          config.purpose,
          new URL(uri).origin,
          undefined,
          {
            callbackPath: new URL(uri).pathname,
            group: config.group ?? undefined,
            groups: config.scopes.includes("groups"),
          },
        );
        await db
          .update(oauthClient)
          .set({
            name: config.name,
            redirectUris: [uri],
            scopes: key === "studio" ? [...config.scopes].reverse() : config.scopes,
          })
          .where(eq(oauthClient.clientId, client.id));
        await db
          .update(clientPolicy)
          .set({
            requiredGroup: config.group,
            requiresPrivate: config.private,
            application: key,
            listed: config.listed,
            registration: null,
            delivery: "ready",
          })
          .where(eq(clientPolicy.clientId, client.id));
        await bindFixtureClient(authority, client.id);
        if (key === "reports") {
          // Isolated examples for the overview, notification retry and operation history.
          const id = randomUUID();
          await db.insert(operation).values({
            id,
            userId: op.id,
            scope: randomUUID(),
            keyHash: randomUUID(),
            inputHash: randomUUID(),
            action: "member.update",
            target: target.id,
            state: "unknown",
            expiresAt: new Date(Date.now() + 300_000),
          });
          await db.insert(outbox).values(
            (["failed", "failed", "sent", "ready"] as const).map((state) => ({
              id: randomUUID(),
              operationId: id,
              clientId: client.id,
              accessId: randomUUID(),
              state,
              attempts: state === "failed" ? 6 : state === "sent" ? 1 : 0,
              sentAt: state === "sent" ? new Date() : null,
            })),
          );
          await record(db, {
            action: "member.update",
            actor: op.id,
            target: target.id,
            decision: "pending",
            reason: "security_review",
            operationId: id,
          });
        }
        if (key === "blog")
          await db.insert(oauthConsent).values({
            id: randomUUID(),
            userId: op.id,
            clientId: client.id,
            scopes: config.scopes,
            updatedAt: new Date(),
            createdAt: new Date(),
          });
      }
      await test.pool.query(
        `insert into audit_event (id,at,request_id,actor,target,action,decision,reason)
     select gen_random_uuid()::text, (now() at time zone 'Asia/Shanghai')::date - d::int + time '12:00' - interval '8 hours',
      gen_random_uuid()::text,$1,$1,'login',case when i%9=0 then 'denied' else 'allowed' end,
      case when i%9=0 then 'invalid_credentials' else 'signed_in' end
     from unnest(array[21,17,34,24,41,18]) with ordinality t(n,d),lateral generate_series(1,n) x(i)`,
        [target.id],
      );
      for (const [action, reason] of [
        ["client.update", "applied"],
        ["member.add", "applied"],
        ["admin.session", "verified"],
        ["login", "signed_in"],
      ] as const)
        await record(db, { action, actor: op.id, target: target.id, decision: "allowed", reason });
      mark("launch");
      await lab.start(test.url, secret, {
        GOOGLE_CLIENT_ID: "loopback-google",
        GOOGLE_CLIENT_SECRET: randomBytes(32).toString("hex"),
        SEER_PRIVATE_INGRESS_KEY: ingress,
        SEER_ALLOWED_CALLBACKS: callbacks,
        SEER_FRAME_ORIGIN: lab.reader,
        SEER_PRIVATE_FRAME_ORIGIN: lab.manager,
      });
      const publicAdmin = await lab.request(`${origin}/api/v1/admin/session`, "GET", {
        "x-seer-private-ingress": ingress,
      });
      assert.equal(publicAdmin.status, 404);
      for (const name of ["live", "ready", "metrics"]) {
        const route = `/internal/health/${name}`;
        assert.equal((await lab.request(origin + route)).status, 404);
        const probe = await lab.request(lab.serviceOrigin + route);
        assert.equal(probe.status, 200);
        assert.ok(probe.headers.get("cache-control")?.includes("no-store"));
      }
      lab.privateIngress(ingress);
      const channel =
        process.env.P0_BROWSER ||
        (!existsSync(chromium.executablePath()) && existsSync("/Applications/Google Chrome.app")
          ? "chrome"
          : undefined);
      const browser = await chromium.launch({ channel, headless: !demo, args: lab.args });
      try {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 985 },
          reducedMotion: "reduce",
        });
        const page = await context.newPage();
        page.setDefaultTimeout(15000);
        const errors: string[] = [];
        page.on("pageerror", (err) => {
          errors.push(err.name);
          console.error("FAIL page exception", err.name);
        });
        page.on("response", (res) => {
          if (res.status() >= 400 && new URL(res.url()).pathname.startsWith("/api/v1/admin/"))
            console.log(
              "PASS lab observed",
              res.request().method(),
              new URL(res.url()).pathname.split("/").slice(0, 5).join("/"),
              res.status(),
            );
        });
        const approvals = await interceptGoogle(context, origin, [origin]);
        await interceptGoogleTest(context, lab);
        mark("failed login audit");
        await page.goto(`${origin}/sign-in`);
        await button(page, "使用用户名和密码").click();
        await page.locator("#email").fill(target.email);
        await page.locator("#password").fill(randomBytes(24).toString("hex"));
        const failure = page.waitForResponse((r) => r.url().endsWith("/identity/sign-in"));
        await button(page, "登录").click();
        assert.equal((await failure).status(), 401);
        await page.getByText("登录失败，请核对账户和密码。", { exact: true }).waitFor();
        mark("administrator center login");
        await page.locator("#email").fill(op.email);
        await page.locator("#password").fill(op.password);
        const second = page.waitForResponse((r) => r.url().endsWith("/identity/sign-in"));
        await button(page, "登录").click();
        const signedIn = await second;
        if (signedIn.status() !== 202) console.error("FAIL center status", signedIn.status());
        assert.equal(signedIn.status(), 202);
        const otp = op.totp;
        assert.ok(otp);
        const loginCode = page.locator("#code");
        await loginCode.waitFor();
        assert.equal(await button(page, "改用安全密钥").count(), 0);
        // Reserve consecutive steps for the center login, private gate, and high-risk change.
        const remaining = 30_000 - (Date.now() % 30_000);
        if (remaining < 2_000) await delay(remaining + 100);
        await loginCode.fill(otp.generate({ timestamp: Date.now() - 30_000 }));
        const [apps] = await Promise.all([
          page.waitForResponse(`${origin}/api/v1/me/apps`),
          page.waitForURL((url) => url.pathname === "/account/overview"),
          button(page, "验证").click(),
        ]);
        mark(`account shortcuts (HTTP ${apps.status()})`);
        assert.equal(apps.status(), 200);
        const consoleEntry = page.locator('a[href="/admin"]');
        await consoleEntry.waitFor();
        await waitForContent(page, ".ac-recent .ac-rows");
        await waitForContent(page, ".ac-hero");
        const shortcuts = page.locator(".ac-app-grid a");
        await shortcuts.first().waitFor();
        assert.equal(await shortcuts.first().getAttribute("href"), "https://blog.example.test/");
        await capture(page, "account");
        await consoleEntry.click();
        mark("private gate");
        await page.locator("#one-time").waitFor();
        await capture(page, "gate");
        assert.equal(await button(page, "改用安全密钥").count(), 0);
        await page.locator("#one-time").fill(otp.generate());
        const opened = page.waitForResponse(
          (r) => r.url().endsWith("/admin/session") && r.request().method() === "POST",
        );
        await button(page, "进入管理控制台").click();
        assert.equal((await opened).status(), 200);
        mark("overview");
        await page.getByRole("heading", { name: "登录次数" }).waitFor();
        await button(page, "显示数值").press("Enter");
        assert.equal(await page.locator(".adm-values tbody tr").count(), 7);
        await button(page, "隐藏数值").click();
        await capture(page, "overview");
        if (demo) {
          console.log("管理演示已在隔离浏览器中打开。仅含示例数据。按 Ctrl+C 或关闭窗口结束。");
          const controller = new AbortController();
          const stop = () => controller.abort();
          page.once("close", stop);
          process.once("SIGINT", stop);
          let step = Math.floor(Date.now() / 30000);
          try {
            while (!controller.signal.aborted) {
              await delay(550, undefined, { signal: controller.signal });
              if (
                new URL(page.url()).origin !== origin ||
                new URL(page.url()).pathname.split("/")[1] !== "admin"
              )
                continue;
              if (
                (await page.locator("#one-time").isVisible()) &&
                !(await page.locator("#one-time").inputValue()) &&
                Math.floor(Date.now() / 30000) > step
              ) {
                step = Math.floor(Date.now() / 30000);
                await page.locator("#one-time").fill(otp.generate());
              }
            }
          } catch (error) {
            if (!controller.signal.aborted) throw error;
          } finally {
            process.off("SIGINT", stop);
          }
          return;
        }
        mark("single-column desktop overview");
        await page.setViewportSize({ width: 1024, height: 985 });
        await capture(page, "overview-1024");
        await page.setViewportSize({ width: 1440, height: 985 });
        await page
          .locator(".ws-sidebar")
          .getByRole("link", { name: "用户与群组", exact: true })
          .waitFor();
        await page.locator(".adm-session").click();
        await page.getByRole("heading", { name: "管理会话" }).waitFor();
        await button(page, "刷新数据").click();
        mark("overview notifications");
        await page.locator(".adm-attention a").filter({ hasText: "应用通知发送失败" }).click();
        await page.getByRole("heading", { name: "处理失败通知" }).waitFor();
        await page
          .getByRole("dialog")
          .locator(".adm-row")
          .filter({ hasText: "Reports" })
          .first()
          .click();
        await button(page, "重新投递").waitFor();
        await capture(page, "failed-notification");
        await page.keyboard.press("Escape");
        await page.goto(`${origin}/admin`);
        mark("active session drill down");
        await page.locator(".adm-metrics a").filter({ hasText: "活跃会话" }).click();
        await page.locator(".adm-row-link").first().waitFor();
        assert.equal(new URL(page.url()).searchParams.get("sessions"), "active");
        await page
          .locator(".adm-row-link")
          .filter({ hasText: /[1-9]\d* 个活跃会话/ })
          .first()
          .waitFor();
        await page.goto(`${origin}/admin`);
        mark("filtered audit and detail");
        await page
          .locator(".adm-attention a, .adm-metrics a")
          .filter({ hasText: "登录失败" })
          .click();
        await page.locator(".adm-event-link").first().waitFor();
        const filtered = new URL(page.url());
        assert.equal(filtered.searchParams.get("action"), "login");
        assert.equal(filtered.searchParams.get("decision"), "denied");
        await capture(page, "audit");
        await page.locator(".adm-event-link").first().focus();
        await page.keyboard.press("Enter");
        await button(page, "查看账户与设备").click();
        mark("revoke device");
        await page.locator(".adm-device").first().click();
        await button(page, "撤销会话").waitFor();
        await capture(page, "device");
        await button(page, "撤销会话").first().click();
        const confirmation = await button(page, "确认变更").evaluateHandle((button) =>
          button.closest('[role="dialog"]'),
        );
        await button(page, "确认变更").click();
        await page.locator("#one-time").waitFor();
        assert.ok(
          await confirmation.evaluate(
            (dialog) => dialog?.querySelector("#one-time") === document.querySelector("#one-time"),
          ),
        );
        await confirmation.dispose();
        await capture(page, "confirm");
        await checkProofLayout(page);
        mark("verified device withdrawal");
        const revokeStep = Math.floor(Date.now() / 30_000) + 1;
        await page.locator("#one-time").fill(otp.generate({ timestamp: revokeStep * 30_000 }));
        await button(page, "验证并确认").click();
        await page.getByText("该账户没有已登录的设备", { exact: true }).waitFor();
        assert.equal(
          await authority.auth.api.getSession({ headers: new Headers({ cookie: target.cookie }) }),
          null,
        );
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        mark("keyboard focus and stale write");
        assert.equal(page.url(), filtered.href);
        await page.waitForFunction(() =>
          document.activeElement?.classList.contains("adm-event-link"),
        );
        await page.goto(`${origin}/admin/users`);
        await page.locator(".adm-users .adm-row-link").first().waitFor();
        await capture(page, "directory");
        mark("private user search");
        const searched = page.waitForResponse(
          (r) =>
            new URL(r.url()).pathname === "/api/v1/admin/users/search" &&
            r.request().method() === "POST",
        );
        await page.locator("#q").fill(target.email);
        await button(page, "查询").click();
        const result = await searched;
        assert.equal(result.status(), 200);
        assert.equal(new URL(result.url()).search, "");
        assert.ok(!new URL(page.url()).searchParams.has("q"));
        await page.locator("form.adm-toolbar").getByRole("button", { name: "重置" }).waitFor();
        await page.waitForFunction(
          () => document.querySelectorAll(".adm-users .adm-row-link").length === 1,
        );
        await page
          .locator(".adm-users .adm-row-link")
          .filter({ hasText: "周明月" })
          .first()
          .click();
        await button(page, "停用账户").waitFor();
        await test.pool.query("update access_principal set version=version+1 where user_id=$1", [
          target.id,
        ]);
        await button(page, "停用账户").click();
        await button(page, "确认变更").click();
        await button(page, "刷新记录").waitFor();
        await capture(page, "conflict");
        // The old details stay visible while the 412 refresh is in flight.
        // Wait for the new version before opening its keyed membership editor.
        const [reloaded] = await Promise.all([
          page.waitForResponse(
            (r) =>
              r.url() === `${origin}/api/v1/admin/users/${target.id}` &&
              r.request().method() === "GET",
          ),
          button(page, "刷新记录").click(),
        ]);
        assert.equal(reloaded.status(), 200);
        await reloaded.finished();
        await button(page, "停用账户").waitFor();
        mark("membership impact preview");
        await button(page, "调整分组").click();
        await page.getByRole("checkbox").first().click();
        await button(page, "检查变更").click();
        await page.getByRole("heading", { name: "检查分组变更" }).waitFor();
        await capture(page, "membership-preview");
        await page
          .getByRole("dialog")
          .last()
          .getByRole("button", { name: "返回", exact: true })
          .click();
        await page.keyboard.press("Escape");
        mark("private audit search");
        await page.goto(`${origin}/admin/audit?action=session.revoke`);
        await page.locator("#audit-q").fill("周明月");
        const auditSearch = page.waitForResponse(
          (r) => r.url().endsWith("/admin/audit/search") && r.request().method() === "POST",
        );
        await button(page, "搜索").click();
        const auditResult = await auditSearch;
        assert.equal(auditResult.status(), 200);
        assert.equal(auditResult.request().postDataJSON().q, "周明月");
        assert.ok(!new URL(page.url()).searchParams.has("q"));
        await page.locator(".adm-event-link").getByText("撤销设备会话", { exact: true }).waitFor();
        await page.locator(".adm-event-link").first().click();
        await page.getByText("中心操作", { exact: true }).waitFor();
        await button(page, "刷新进度").click();
        await page.keyboard.press("Escape");
        mark("concurrent group edit");
        await page.goto(`${origin}/admin/groups?group=report-managers`);
        await page.getByRole("heading", { name: "分析组", exact: true }).waitFor();
        await button(page, "查看完整名单").click();
        await page.getByRole("heading", { name: "全部组成员" }).waitFor();
        await button(page, "关闭").last().click();
        await button(page, "重命名").click();
        await page.locator("#group-name").fill("数据分析组");
        await test.pool.query(
          "UPDATE access_group SET name='站点分析组', version=version+1 WHERE key='report-managers'",
        );
        await button(page, "下一步").click();
        await button(page, "确认变更").click();
        await button(page, "刷新记录").click();
        await page.waitForFunction(
          () => document.querySelector<HTMLInputElement>("#group-name")?.value === "站点分析组",
        );
        await page.keyboard.press("Escape");
        for (const [width, environment, strict] of [
          [1280, "production", false],
          [360, "staging", true],
        ] as const) {
          mark(`register a custom client at ${width}`);
          await page.setViewportSize({ width, height: 844 });
          await page.goto(`${origin}/admin/clients`);
          await page.getByRole("link", { name: "添加应用", exact: true }).click();
          await page.getByRole("radio", { name: "标准 OIDC" }).check();
          await button(page, "登记新应用").click();
          await page.locator("#app-key").fill("workspace");
          await page.locator("#app-environment").fill(environment);
          const name = `Workspace ${environment}`;
          const callback = `https://${environment}.example.test/auth/callback`;
          await page.locator("#app-name").fill(name);
          await page.locator("#app-url").fill(callback);
          await capture(page, `registration-${width}`);
          await button(page, "下一步").click();
          await page.locator("#app-policy").waitFor();
          assert.ok(await page.getByRole("checkbox", { name: /openid/ }).isChecked());
          assert.equal(await page.getByRole("checkbox", { name: /groups/ }).count(), 0);
          if (strict) {
            await page.locator("#app-policy").selectOption("admin");
            await page.locator("#app-group").selectOption("editors");
            await page.getByRole("checkbox", { name: /groups/ }).click();
          }
          await capture(page, `client-policy-${width}`);
          await button(page, "核对登记信息").click();
          const registered = page.waitForResponse(
            (r) => r.url().endsWith("/admin/clients") && r.request().method() === "POST",
          );
          await page
            .locator(".adm-confirm")
            .getByRole("button", { name: "登记应用", exact: true })
            .click();
          const created = await registered;
          assert.equal(created.status(), 201);
          const data = created.request().postDataJSON();
          assert.deepEqual(data.redirectUris, [callback]);
          assert.deepEqual(data.scopes, strict ? ["openid", "groups"] : ["openid"]);
          assert.deepEqual(data.policy, {
            purpose: strict ? "admin" : "reader",
            private: strict,
            listed: false,
            group: strict ? "editors" : null,
          });
          const receipt = await created.json();
          assert.equal(receipt.enabled, false);
          assert.equal(receipt.delivery, "pending");
          await page.getByRole("heading", { name: "接入方式", level: 1 }).waitFor();
          await button(page, "继续").click();
          await page.getByText(callback, { exact: true }).waitFor();
          await button(page, "继续").click();
          await page.getByRole("heading", { name: "访问策略", level: 1 }).waitFor();
          await button(page, "继续").click();
          await page
            .getByText(`${lab.issuer}/.well-known/openid-configuration`, { exact: true })
            .waitFor();
          await button(page, "继续").click();
          await page.getByRole("link", { name: "管理配置与启用状态" }).click();
          assert.equal(new URL(page.url()).pathname, `/admin/clients/${receipt.clientId}`);
          await page.getByRole("heading", { name, level: 1, exact: true }).waitFor();
          await page.getByText(`SEER_ISSUER=${lab.issuer}`, { exact: true }).waitFor();
          await page.getByText(`SEER_CLIENT_ID=${receipt.clientId}`, { exact: true }).waitFor();
          assert.ok(await button(page, "启用应用").isDisabled());
          await capture(page, `integration-${width}`);
          const dir = await mkdtemp(join(await realpath(tmpdir()), "seer-console-"));
          try {
            assert.equal(
              await deliverCredentials(db, receipt.operationId, join(dir, "client.json"), "issue"),
              "delivered",
            );
          } finally {
            await rm(dir, { recursive: true, force: true });
          }
          await page.reload();
          await button(page, "启用应用").click();
          await button(page, "确认变更").click();
          await button(page, "停用应用").waitFor();
          mark(`check the embedded login origin at ${width}px`);
          const expected = strict ? lab.manager : lab.reader;
          const other = strict ? lab.reader : lab.manager;
          await page.getByText(expected, { exact: true }).waitFor();
          assert.equal(await page.getByText(other, { exact: true }).count(), 0);
          await page.getByRole("link", { name: "安装 SDK 与检查接入配置" }).click();
          await button(page, "应用信息").click();
          await page.getByRole("radio", { name: "同页登录" }).check();
          await button(page, "域名与回调").click();
          const snippet = await page
            .locator("code")
            .filter({ hasText: "SEER_FRAME_ORIGIN=" })
            .innerText();
          assert.deepEqual(
            snippet.split("\n").filter((line) => line.includes("FRAME_ORIGIN=")),
            ["SEER_FRAME_ORIGIN=" + expected],
          );
          assert.ok(!snippet.includes(other));
          await capture(page, `frame-setup-${width}`);
        }
        console.log(
          "PASS custom OIDC registration, two environments, strict group, handoff and enable",
        );
        await page.setViewportSize({ width: 1440, height: 985 });
        mark("concurrent client edit");
        await page.goto(`${origin}/admin/clients`);
        await page.locator(".adm-app-link").filter({ hasText: examples.studio.name }).click();
        await page.getByRole("link", { name: "接入配置", exact: true }).click();
        await button(page, "编辑配置").click();
        await page.locator("#app-name").fill("Blog 内容管理");
        const changedId = new URL(page.url()).pathname.split("/").at(-1);
        await test.pool.query("UPDATE client_policy SET version=version+1 WHERE client_id=$1", [
          changedId,
        ]);
        await button(page, "核对配置").click();
        await button(page, "更新配置").click();
        await button(page, "刷新记录").click();
        await button(page, "编辑配置").click();
        assert.notEqual(await page.locator("#app-name").inputValue(), "Blog 内容管理");
        mark("explicit application edits share recent management verification");
        await button(page, "核对配置").click();
        await page.getByText("配置没有变化，无需保存。").waitFor();
        for (const [width, name] of [
          [1280, "Blog 管理后台"],
          [390, "Blog 编辑部"],
        ] as const) {
          await page.setViewportSize({ width, height: 844 });
          await page.locator("#app-name").fill(name);
          await button(page, "核对配置").click();
          await capture(page, `confirm-client-${width}`);
          // The policy snapshot can refresh the heading before the versioned client arrives.
          // Hold the client response to exercise that order on both layouts.
          let release!: () => void;
          const pending = new Promise<void>((resolve) => {
            release = resolve;
          });
          await page.route(
            `${origin}/api/v1/admin/clients`,
            async (route) => {
              await pending;
              await route.continue();
            },
            { times: 1 },
          );
          const change = page.waitForResponse(
            (r) =>
              r.url().endsWith(`/admin/clients/${changedId}`) && r.request().method() === "PATCH",
          );
          await button(page, "更新配置").click();
          const updated = await change;
          assert.equal(updated.status(), 200);
          assert.deepEqual(updated.request().postDataJSON(), { name });
          let blocked: boolean;
          try {
            await page.getByRole("heading", { name, exact: true, level: 1 }).waitFor();
            blocked = await button(page, "编辑配置").isDisabled();
          } finally {
            release();
          }
          assert.equal(await page.locator("#one-time").count(), 0);
          await button(page, "编辑配置").click();
          assert.equal(await page.locator("#app-name").inputValue(), name);
          assert.ok(blocked, "editor must not reopen with an outdated client version");
        }
        if (process.argv.includes("--verify-window")) {
          // Use real, previously unused time steps. Keep the wait out of the
          // quick layout test and never reset the replay counter.
          let previousStep = revokeStep;
          const nextTimeStep = async () => {
            await delay(Math.max(0, previousStep * 30_000 + 200 - Date.now()));
            previousStep = Math.floor(Date.now() / 30_000) + 1;
            return otp.generate({ timestamp: previousStep * 30_000 });
          };
          mark("expired configuration window and next confirmation");
          await test.pool.query(
            "UPDATE admin_session SET created_at=now()-interval '12 minutes', verified_at=now()-interval '11 minutes' WHERE user_id=$1",
            [op.id],
          );
          const edit = async (name: string) => {
            await page.locator("#app-name").fill(name);
            await button(page, "核对配置").click();
          };
          const confirm = async () => {
            const response = page.waitForResponse(
              (r) =>
                r.url().endsWith(`/admin/clients/${changedId}`) && r.request().method() === "PATCH",
            );
            await button(page, "更新配置").click();
            return response;
          };
          await edit("Blog 投稿管理");
          assert.equal((await (await confirm()).json()).code, "step_up_required");
          await page.locator("#one-time").fill(await nextTimeStep());
          await button(page, "验证并确认").click();
          await page
            .getByRole("heading", { name: "Blog 投稿管理", exact: true, level: 1 })
            .waitFor();
          await button(page, "编辑配置").click();
          await edit("Blog 管理");
          assert.equal((await confirm()).status(), 200);
          await page.getByRole("heading", { name: "Blog 管理", exact: true, level: 1 }).waitFor();
          assert.equal(await page.locator("#one-time").count(), 0);

          mark("another tab opens a new management session before confirmation");
          const sibling = await context.newPage();
          await sibling.goto(`${origin}/admin`);
          await page.bringToFront();
          const code = await nextTimeStep();
          await button(page, "编辑配置").click();
          await edit("Blog 稿件中心");
          const renewed = await sibling.evaluate(async (code) => {
            const response = await fetch("/api/v1/admin/session", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({ code }),
            });
            return response.status;
          }, code);
          assert.equal(renewed, 200);
          assert.equal((await (await confirm()).json()).code, "admin_session_changed");
          await sibling.close();
          await button(page, "刷新页面").click();
          await page.getByRole("heading", { name: "Blog 管理", exact: true, level: 1 }).waitFor();
          console.log(
            "PASS V13 fresh proof after expiry, second save, stale form rejected and reloaded",
          );
        }
        mark("global search");
        // The fast path leaves the client editor open. Shortcuts must not stack dialogs.
        if (await page.locator("#app-name").isVisible()) {
          await page.keyboard.press("Control+k");
          assert.equal(await page.getByRole("textbox", { name: "搜索控制台" }).count(), 0);
          await page.getByRole("dialog").getByRole("button", { name: "取消", exact: true }).click();
          await page.locator('[role="dialog"]').waitFor({ state: "detached" });
        }
        await page.keyboard.press("Control+k");
        const finder = page.getByRole("textbox", { name: "搜索控制台" });
        await finder.fill("Blog");
        await page.locator(".sa-hits a").filter({ hasText: "Blog" }).first().waitFor();
        await page.keyboard.press("Escape");
        await finder.waitFor({ state: "hidden" });
        mark("tablet and mobile");
        for (const width of [768, 360]) {
          await page.setViewportSize({ width, height: 844 });
          for (const [route, selector] of [
            ["/admin", ".adm-metrics"],
            ["/admin/users", ".adm-users .adm-row-link"],
            ["/admin/groups", ".adm-selected-group"],
            ["/admin/clients", ".adm-app-link"],
            ["/admin/policies", ".sa-graph"],
            ["/admin/sets", ".sa-panel"],
            ["/admin/tests", ".sa-split"],
            ["/admin/setup", ".sa-split"],
            ["/admin/settings", ".sa-panel"],
            ["/admin/audit", ".adm-event-link"],
            ["/admin/deliveries", ".adm-operations-list .adm-row"],
            ["/account/profile", "#display-name"],
            ["/account/apps", ".ac-app-launch"],
            ["/account/consents", ".ac-grant"],
          ] as const) {
            mark(`viewport ${width} ${route}`);
            await page.goto(origin + route);
            await waitForContent(page, selector);
            if (route === "/admin/policies") {
              await button(page, "管理默认策略").click();
              await button(page, "修改默认访问").waitFor();
              assert.equal(await page.locator(".sa-split input[type=checkbox]").count(), 0);
              await capture(page, "default-access-" + width);
              await button(page, "修改默认访问").click();
              const option = page.locator(".sa-split input[type=checkbox]:enabled").first();
              await option.waitFor();
              const original = await option.isChecked();
              await option.click();
              await button(page, "放弃更改").click();
              assert.equal(await option.isChecked(), original);
              await button(page, "返回目录").click();
              await waitForContent(page, ".sa-graph");
            }
            if (route === "/admin/setup") {
              const apps = page.locator(".sa-split select").first();
              await apps.selectOption({ index: 1 });
              const upload = button(page, "更换应用图标");
              await upload.waitFor();
              if (await upload.isEnabled()) {
                await upload.click();
                const picker = page.getByRole("dialog", { name: "应用图标" });
                await picker.locator("input[type=file]").setInputFiles({
                  name: "blog.svg",
                  mimeType: "image/svg+xml",
                  buffer: Buffer.from(
                    '<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><circle cx="16" cy="16" r="12" fill="#2460da"/></svg>',
                  ),
                });
                await picker.locator("canvas").waitFor();
                await picker.getByRole("button", { name: "取消", exact: true }).click();
              }
              await page.getByRole("radio", { name: "同页登录" }).check();
              // Old values remain visible while refreshing. A check must wait for both reads.
              await button(page, "检查接入").click();
              const slower = width === 360 ? "policies" : "clients";
              const faster = slower === "clients" ? "policies" : "clients";
              let resume!: () => void;
              const hold = new Promise<void>((resolve) => {
                resume = resolve;
              });
              await page.route(
                `${origin}/api/v1/admin/${slower}`,
                async (route) => {
                  await hold;
                  await route.continue();
                },
                { times: 1 },
              );
              const first = page.waitForResponse(`${origin}/api/v1/admin/${faster}`);
              try {
                await button(page, "检查配置").click();
                assert.ok((await first).ok());
                await page.getByRole("heading", { name: "正在检查接入配置…" }).waitFor();
                assert.ok(await button(page, "正在检查…").isDisabled());
              } finally {
                resume();
              }
              await button(page, "重新检查").waitFor();
              await button(page, "预览登录").click();
              await button(page, "手机").click();
              await button(page, "深色").click();
              await button(page, "无边框").click();
              await button(page, "English").click();
              await button(page, "访问受限").click();
              await button(page, "Switch account").click();
              await capture(page, "preview-" + width);
              await button(page, "查看安装代码").click();
              const code = await page.locator("code").filter({ hasText: "SignInCard" }).innerText();
              for (const prop of [
                'mode="embedded"',
                'layout="borderless"',
                'theme="dark"',
                'locale="en"',
              ])
                assert.ok(code.includes(prop));
            }
            if (route === "/account/apps") {
              const entries = await page
                .locator(selector)
                .evaluateAll((links) => links.map((link) => link.getAttribute("href")));
              assert.deepEqual(entries, [
                "https://blog.example.test/",
                "https://board.example.test/",
                "https://reports.example.test/",
              ]);
              assert.ok(!entries.includes("https://admin.blog.example.test/"));
              assert.equal(
                await page.getByRole("link", { name: /Board/ }).getAttribute("href"),
                "https://board.example.test/",
              );
              assert.equal(
                await page.getByRole("link", { name: /Reports/ }).getAttribute("href"),
                "https://reports.example.test/",
              );
            }
            await capture(page, `${route.replaceAll("/", "-").slice(1)}-${width}`);
            if (route === "/admin/deliveries" || route === "/admin/audit") {
              const current = page.locator('.sa-rail nav a[aria-current="page"]');
              assert.equal(await current.getAttribute("href"), "/admin/audit");
              const name = route === "/admin/audit" ? "管理审计" : "操作与通知";
              const tab = page.locator(".sa-tabs").getByRole("link", { name, exact: true });
              assert.equal(await tab.getAttribute("href"), route);
            }
            if (route === "/admin" && width === 360) {
              await button(page, "切换导航").click();
              await page.locator(".sa-rail").getByRole("link", { name: "用户与群组" }).waitFor();
              await capture(page, "navigation");
              await button(page, "关闭导航").click({ position: { x: width - 18, y: 120 } });
              await button(page, "关闭导航").waitFor({ state: "detached" });
              assert.equal(await button(page, "切换导航").getAttribute("aria-expanded"), "false");
            }
            if (route === "/admin/clients") {
              await page.locator(".adm-app-link").filter({ hasText: examples.board.name }).click();
              await waitForContent(page, ".sa-graph");
              await capture(page, `application-${width}`);
              for (const name of ["访问控制", "登录与安全", "用户与会话", "日志", "接入配置"]) {
                await page
                  .locator(".sa-tabs")
                  .first()
                  .getByRole("link", { name, exact: true })
                  .click();
                await waitForContent(page, ".sa-panel");
                await capture(page, `app-${name}-${width}`);
              }
              await button(page, "编辑配置").click();
              await page.locator("#app-url").waitFor();
              await capture(page, `client-edit-${width}`);
            }
          }
        }
        mark("consent withdrawal and profile");
        await page
          .getByRole("button", { name: /^管理授权/ })
          .first()
          .click();
        await button(page, "撤回授权").click();
        await button(page, "确认撤回").click();
        await page.getByText("没有已授权的应用").waitFor();
        await page.goto(`${origin}/account/profile`);
        await page.locator("#display-name").fill("林清");
        await button(page, "保存").click();
        await page.getByText("个人资料已更新。").waitFor();
        await page.goto(`${origin}/admin`);
        await waitForContent(page, ".adm-metrics");
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "200%";
        });
        await capture(page, "large-type");
        await page.evaluate(() => {
          document.documentElement.style.fontSize = "";
        });
        await button(page, "切换导航").click();
        await button(page, "退出管理端").click();
        await page.locator("#admin-identifier").waitFor();
        assert.equal(
          await page.evaluate(async () => (await fetch("/api/v1/admin/users")).status),
          403,
        );
        mark("independent private login");
        const independent = await registerUser(authority, "control", { totp: true });
        await db.insert(authorityAdmin).values({ userId: independent.id });
        await page.locator("#admin-identifier").fill(independent.email);
        await page.locator("#admin-password").fill(independent.password);
        const ticket = page.waitForResponse((r) => r.url().endsWith("/admin/session/login"));
        await button(page, "继续验证").click();
        assert.equal((await ticket).status(), 202);
        assert.ok(independent.totp);
        await page.locator("#one-time").fill(independent.totp.generate());
        const verified = page.waitForResponse((r) => r.url().endsWith("/admin/session/verify"));
        await button(page, "进入管理控制台").click();
        assert.equal((await verified).status(), 200);
        await waitForContent(page, ".adm-metrics");
        mark("default method draft and keyboard cancellation");
        await page.goto(`${origin}/admin/settings`);
        mark("Google configuration and isolated test");
        await page.getByText("尚未启用 · 未测试").waitFor();
        await button(page, "查看设置").click();
        assert.ok(await button(page, "启用登录").isDisabled());
        await page.keyboard.press("Escape");
        const pending = context.waitForEvent("page", { timeout: 15000 });
        await button(page, "测试授权").click();
        const popup = await pending;
        await popup.getByText(/测试已结束/).waitFor({ timeout: 15000 });
        assert.equal(approvals(), 1);
        await popup.close();
        const panel = page.locator(".sa-panel").filter({ hasText: "第三方登录" });
        await panel.getByRole("button", { name: "刷新", exact: true }).click();
        await page.getByText("尚未启用 · 测试通过").waitFor();
        await button(page, "查看设置").click();
        await page.getByRole("checkbox", { name: /全部应用/ }).uncheck();
        assert.equal(await button(page, "启用登录").isDisabled(), false);
        const size = page.viewportSize();
        assert.ok(size);
        for (const width of [1440, 360]) {
          await page.setViewportSize({ width, height: 844 });
          await capture(page, "google-" + width);
        }
        await page.setViewportSize(size);
        await page.keyboard.press("Escape");
        await page.getByRole("dialog").waitFor({ state: "hidden" });
        console.log("PASS Google admin test, gated activation and scope picker at 1440/360");
        mark("default method draft and keyboard cancellation");
        await button(page, "设置默认方式").click();
        const key = page.getByRole("radio", { name: /安全密钥/ });
        const save = button(page, "保存设置");
        assert.ok(await save.isDisabled());
        await key.check();
        assert.equal(await page.locator("#one-time").count(), 0);
        await capture(page, "default-method");
        await save.click();
        await page.locator("#one-time").fill("12");
        await page.keyboard.press("Escape");
        await save.waitFor();
        assert.ok(await key.isChecked());
        await page.waitForFunction(() => document.activeElement?.textContent === "保存设置");
        await save.click();
        const code = page.locator("#one-time");
        assert.ok(!(await code.inputValue()));
        await code.fill(independent.totp.generate({ timestamp: Date.now() + 30_000 }));
        await button(page, "验证并保存").click();
        await page.getByText("默认验证方式已保存。").waitFor();
        await page.reload();
        await page.getByText(/^平台默认使用安全密钥/).waitFor();
        console.log(
          "PASS in-place proof, narrow OTP bounds, cancel, resume and save platform default",
        );
        mark("independent administrator logout");
        await button(page, "切换导航").click();
        const rail = page.locator(".sa-rail");
        await rail.locator(".adm-session").filter({ hasText: "control" }).waitFor();
        await rail.getByRole("button", { name: "退出管理端", exact: true }).click();
        await page.locator("#admin-identifier").waitFor();
        const sessionCode = await page.evaluate(
          async () => (await (await fetch("/api/v1/admin/session")).json()).code,
        );
        assert.equal(sessionCode, "admin_session_required");
        assert.deepEqual(errors, []);
        console.log(
          "PASS V10 V13 V14 V15 administrator, sensitive proof, recent verification, 412, profile, consents, 360/390/768/1440, enlarged text",
        );
      } finally {
        await browser.close();
      }
    } finally {
      await lab.close();
    }
  } finally {
    await test.close();
  }
}
main().catch((error) => {
  console.error(`FAIL console lab: ${phase} · ${error.name}`);
  console.error("FAIL safe type", /^[0-9A-Z]{5}$/.test(error.code) ? error.code : "other");
  console.error("FAIL assertion at", error.stack?.match(/console-lab.ts:\d+/)?.[0]);
  process.exitCode = 1;
});
