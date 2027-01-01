import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import { chromium, expect, type Page } from "@playwright/test";
import { tokenPattern } from "../src/lib/management";
import { currentSdkVersion } from "../src/lib/sdk-version";
import { createAuthority } from "../src/server/authority";
import { migrateDatabase } from "../src/server/db/migrate";
import { authorityAdmin } from "../src/server/db/schema";
import { registerClient, registerUser } from "../tests/support/fixtures";
import { laboratory } from "../tests/support/https";
import { testDatabase } from "../tests/support/postgres";

let phase = "initialization";
const overflows: string[] = [];
function mark(value: string) {
  phase = value;
  if (process.env.P0_SCREENSHOTS === "1") console.info("CHECK", value);
}
async function checkLayout(page: Page, name: string) {
  for (const width of [1440, 768, 390, 360]) {
    await page.setViewportSize({ width, height: width > 768 ? 960 : 844 });
    await page.evaluate(async () => {
      await document.fonts.ready;
      await new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      );
    });
    assert.equal(await page.locator(".ws-header h1:visible").count(), 1, name);
    assert.equal(await page.locator("main h1:visible").count(), 0, name);
    const overflow = await page.evaluate(() => {
      const targets = [
        document.documentElement,
        ...document.querySelectorAll(
          ".ws-header, .pat-layout, .pat-actions, .pat-line, .pat-code pre, .pat-list, .pat-table, .pat-prompt, .pat-manual, .adm-dialog, .pat-summary, .pat-tools, .pat-recent, .pat-tabs",
        ),
      ];
      return targets
        .filter((t) => t.scrollWidth > t.clientWidth + 2)
        .map((t) => t.className || t.tagName);
    });
    if (overflow.length)
      overflows.push([name, width, overflow.map((n) => String(n).slice(-35))].join(" "));
    if (process.env.P0_SCREENSHOTS === "1" && (width === 1440 || width === 390))
      await page.screenshot({
        path: ".p0/pat-" + name + "-" + width + ".png",
        fullPage: width === 1440,
        animations: "disabled",
        mask: [
          page.locator(
            ".pat-code code, .pat-entry code, #pat-local, #one-time, .sa-page-heading code",
          ),
        ],
        maskColor: "#cbd5e1",
      });
  }
  await page.setViewportSize({ width: 1440, height: 960 });
}
async function main() {
  const db = await testDatabase();
  try {
    await migrateDatabase(db.pool);
    const lab = await laboratory();
    try {
      const { origin } = lab;
      const secret = randomBytes(32).toString("hex");
      const privateIngressKey = randomBytes(32).toString("hex");
      const service = createAuthority(db.pool, { origin, secret, privateIngressKey });
      const admin = await registerUser(service, "developer", { totp: true });
      const otp = admin.totp;
      assert.ok(otp);
      await service.db.insert(authorityAdmin).values({ userId: admin.id });
      mark("register two apps with the same name");
      const owner = await registerUser(service, "app-owner");
      const blog = await registerClient(service, owner, "reader", "https://blog.example.test");
      const preview = await registerClient(
        service,
        owner,
        "reader",
        "https://preview.example.test",
      );
      // The disposable cluster starts as its schema owner. Run Next under the actual Web grants.
      const grants = readFileSync(new URL("../ops/grants.sql", import.meta.url), "utf8");
      const start = grants.indexOf("REVOKE CREATE ON SCHEMA public");
      assert.ok(start > 0);
      const url = new URL(db.url);
      assert.equal(url.hostname, "127.0.0.1");
      assert.equal(url.pathname, "/postgres");
      const credential = randomBytes(32).toString("hex");
      await db.pool.query(
        `CREATE ROLE seer_web LOGIN PASSWORD '${credential}';CREATE ROLE seer_operator;CREATE ROLE seer_backup;CREATE ROLE seer_mail;CREATE ROLE seer_keys;`,
      );
      await db.pool.query("BEGIN;\n" + grants.slice(start).replaceAll(':"DBNAME"', '"postgres"'));
      url.username = "seer_web";
      url.password = credential;
      await lab.start(url.href, secret, { SEER_PRIVATE_INGRESS_KEY: privateIngressKey });
      lab.privateIngress(privateIngressKey);
      const channel =
        process.env.P0_BROWSER ||
        (!existsSync(chromium.executablePath()) && existsSync("/Applications/Google Chrome.app")
          ? "chrome"
          : undefined);
      const browser = await chromium.launch({ channel, args: lab.args });
      try {
        const context = await browser.newContext({
          viewport: { width: 1440, height: 960 },
          reducedMotion: "reduce",
        });
        // Keep all copy tests in a page-local clipboard. Never touch the host clipboard.
        await context.addInitScript({
          content: `
          (() => {
            let contents = "";
            Object.defineProperty(navigator, "clipboard", {
              configurable: true,
              value: {
                writeText: async text => { contents = text; },
                readText: async () => contents
              }
            });
          })();
        `,
        });
        const page = await context.newPage();
        async function checkCopy(label: string, expected: string) {
          assert.ok(
            await page.evaluate(() => Object.hasOwn(navigator, "clipboard")),
            "In-page clipboard unavailable",
          );
          await button(label).click();
          assert.ok(
            await page.evaluate(
              async (value) => (await navigator.clipboard.readText()) === value,
              expected,
            ),
            "Unexpected clipboard content for " + label,
          );
        }
        const failures: string[] = [];
        const sent: string[] = [];
        page.setDefaultTimeout(7500);
        if (process.env.P0_SCREENSHOTS === "1")
          page.on("response", (r) => {
            if (r.status() >= 400)
              console.info(
                "status",
                r.status(),
                new URL(r.url()).pathname.split("/").slice(0, 5).join("/"),
              );
          });
        page.on("pageerror", (e) => failures.push(e.name));
        page.on("request", (req) => {
          if (req.url().includes("seer_pat_") || req.postData()?.includes("seer_pat_"))
            sent.push(req.method());
        });
        await context.route("**/*", (route) =>
          new URL(route.request().url()).origin === origin ? route.continue() : route.abort(),
        );
        const button = (name: string) => page.getByRole("button", { name, exact: true });
        const title = (name: string) =>
          page.getByRole("heading", { name, exact: true }).first().waitFor();
        const tokens = origin + "/admin/tokens";
        async function verify(action: string) {
          assert.ok(otp);
          await page.locator('[role="dialog"] #one-time').waitFor();
          // Only touch this test's throwaway database, advancing between independent TOTP proofs.
          await db.pool.query(
            "DELETE FROM factor_counter WHERE factor_id IN (SELECT id FROM two_factor WHERE user_id=$1)",
            [admin.id],
          );
          await page.locator("#one-time").fill(otp.generate());
          await button("验证并" + action).click();
          await page.locator('[role="dialog"] #one-time').waitFor({ state: "detached" });
        }
        async function valueOnce() {
          const value = await page.locator(".pat-code code").innerText();
          assert.ok(tokenPattern.test(value));
          assert.ok(!page.url().includes(value));
          const stored = await page.evaluate(() =>
            JSON.stringify([sessionStorage, localStorage, history.state, document.cookie]),
          );
          assert.ok(!stored.includes(value));
          return value;
        }
        async function api(token: string, path: string, body?: object) {
          return lab.transport(origin + "/api/management/v1/" + path, {
            method: body ? "POST" : "GET",
            headers: {
              authorization: "Bearer " + token,
              "x-seer-client": "mcp",
              ...(body
                ? { "content-type": "application/json", "idempotency-key": randomUUID() }
                : {}),
            },
            body: body ? JSON.stringify(body) : undefined,
            redirect: "manual",
            signal: AbortSignal.timeout(6000),
          });
        }
        mark("private administrator sign-in");
        await page.goto(tokens);
        await page.locator("#admin-identifier").fill(admin.email);
        await page.locator("#admin-password").fill(admin.password);
        await button("继续验证").click();
        await page.locator("#one-time").fill(otp.generate());
        const login = page.waitForResponse((r) => r.url().endsWith("/admin/session/verify"));
        await button("进入管理控制台").click();
        assert.equal((await login).status(), 200);
        await page.goto(tokens);
        await title("还没有个人令牌");
        await checkLayout(page, "empty");
        mark("return to the original MCP tab after cancelling an empty form");
        await page.goto(origin + "/admin/mcp?tab=agent");
        const manual = page.getByRole("tab", { name: "手动配置" });
        await manual.click();
        await page.locator("#pat-local").waitFor();
        await page.reload();
        await page.locator("#pat-local").waitFor();
        const createFromMcp = page.getByRole("link", { name: "创建令牌", exact: true });
        await createFromMcp.click();
        await button("取消").click();
        await createFromMcp.and(page.locator(":focus")).waitFor();
        assert.equal(await manual.getAttribute("aria-selected"), "true");
        assert.equal(await page.locator("#pat-local").inputValue(), "");
        await page.goto(tokens);
        mark("create, cancel and resume verification");
        await page.getByRole("link", { name: "创建令牌", exact: true }).click();
        await page.locator("#pat-name").fill("桌面助手");
        assert.equal(await page.locator("#one-time").count(), 0);
        await checkLayout(page, "new");
        mark("same-name app selection in the token form");
        const apps = page.locator("#pat-apps");
        const label = (id: string) => apps.locator(`option[value="${id}"]`).innerText();
        const production = await label(blog.id);
        const staging = await label(preview.id);
        assert.notEqual(production, staging);
        for (const item of [production, staging]) assert.match(item, /^Reader · .+/);
        await apps.selectOption(blog.id);
        await expect(page.locator(".pat-summary")).toContainText(production);
        await apps.selectOption("*multiple");
        await expect(page.getByRole("checkbox", { name: production, exact: true })).toBeChecked();
        await page.getByRole("checkbox", { name: staging, exact: true }).check();
        await expect(page.locator(".pat-summary")).toContainText(staging);
        await checkLayout(page, "app-scope");
        await apps.selectOption("*");
        mark("create, cancel and resume verification");
        await page.getByRole("radio", { name: /完整管理/ }).check();
        // Freeze the edited values during the first round trip, before the challenge arrives.
        const sentDraft = page.waitForRequest(
          (req) => req.url().endsWith("/api/v1/admin/tokens") && req.method() === "POST",
        );
        const releaseDraft = Promise.withResolvers<void>();
        await page.route(
          "**/api/v1/admin/tokens",
          async (route) => {
            await releaseDraft.promise;
            await route.continue();
          },
          { times: 1 },
        );
        await button("创建令牌").click();
        try {
          await sentDraft;
          await expect(page.locator("#pat-name")).toBeDisabled();
          await expect(page.getByRole("radio", { name: /完整管理/ })).toBeDisabled();
          await expect(page.locator("#pat-duration")).toBeDisabled();
        } finally {
          releaseDraft.resolve();
        }
        await title("确认身份");
        await checkLayout(page, "confirm");
        await button("取消").click();
        await page.locator('[role="dialog"]').waitFor({ state: "hidden" });
        await expect(page.locator("#pat-name")).toBeEnabled();
        assert.equal(await page.locator("#pat-name").inputValue(), "桌面助手");
        let sessionRefreshes = 0;
        function countSession(req: import("@playwright/test").Request) {
          if (req.url().endsWith("/api/v1/admin/session") && req.method() === "GET")
            sessionRefreshes++;
        }
        page.on("request", countSession);
        await button("创建令牌").click();
        await verify("创建");
        await title("令牌已创建");
        page.off("request", countSession);
        assert.equal(
          sessionRefreshes,
          0,
          "A one-time reveal must not depend on a new session request",
        );
        const token = await valueOnce();
        await checkLayout(page, "created");
        await checkCopy("复制令牌", token);
        mark("MCP configuration and redacted Agent instructions");
        await button("配置 MCP").click();
        await title("MCP 接入");
        const checkManualConfig = async () => {
          const template = await page.locator(".pat-code code").innerText();
          const config = JSON.parse(template).mcpServers["seer-authority"];
          assert.equal(config.env.SEER_URL, origin);
          assert.ok(config.env.SEER_TOKEN === "<local-token>");
          assert.deepEqual(config.args, ["-y", `@seeridia/authority-mcp@${currentSdkVersion}`]);
          assert.ok(!(await page.locator("body").innerText()).includes(token));
          await checkCopy("复制配置模板（不含令牌）", template);
          await checkCopy("复制完整配置", template.replace("<local-token>", token));
        };
        await checkManualConfig();
        await checkLayout(page, "manual");
        await page.evaluate(() => {
          const write = navigator.clipboard.writeText;
          navigator.clipboard.writeText = () => {
            navigator.clipboard.writeText = write;
            return Promise.reject(new DOMException("Clipboard blocked", "NotAllowedError"));
          };
        });
        await button("复制完整配置").click();
        await page.getByText(/请手动复制模板/).waitFor();
        assert.ok(
          await page.evaluate(() => window.getSelection()?.toString().includes("<local-token>")),
        );
        assert.ok(!(await page.locator("body").innerText()).includes(token));
        await page.getByRole("tab", { name: "发给 Agent" }).click();
        const text = await page.locator(".pat-prompt").innerText();
        assert.ok(text.includes("SEER_TOKEN") && !text.includes(token));
        await checkLayout(page, "agent");
        await checkCopy("复制提示词", text);
        assert.equal(page.url(), origin + "/admin/mcp?tab=agent");
        await manual.click();
        await expect(page.locator("#pat-local")).toHaveValue("");
        assert.equal(page.url(), origin + "/admin/mcp");
        await page.locator("#pat-local").fill(token);
        await page.getByRole("tab", { name: "发给 Agent" }).click();
        assert.ok(!(await page.locator("body").innerText()).includes(token));
        const localState = await page.evaluate(() =>
          JSON.stringify([sessionStorage, localStorage, history.state, document.cookie]),
        );
        assert.ok(!localState.includes(token));
        await page.evaluate(() =>
          Object.defineProperty(navigator, "clipboard", { value: undefined }),
        );
        await button("复制提示词").click();
        await page.getByText("无法访问剪贴板。请选择文本后手动复制。").first().waitFor();
        await page.goto(origin + "/admin/mcp");
        await page.locator("#pat-local").waitFor();
        assert.equal(await page.locator("#pat-local").inputValue(), "");
        await checkLayout(page, "revisit");
        await page.locator("#pat-local").fill(token);
        await button("生成配置").click();
        await checkManualConfig();
        await page.reload();
        await page.locator("#pat-local").waitFor();
        assert.equal(await page.locator("#pat-local").inputValue(), "");
        mark("API approval and recent events");
        assert.equal((await api(token, "me")).status, 200);
        const created = await api(token, "groups", { key: "automation", name: "自动化测试" });
        assert.equal(created.status, 202);
        const { operationId } = await created.json();
        assert.equal((await api(token, "groups/automation")).status, 404);
        await page.goto(tokens);
        const entry = page.locator(".pat-entry").filter({ hasText: "桌面助手" });
        await entry.waitFor();
        await checkLayout(page, "list");
        assert.ok(!(await page.locator("body").innerText()).includes(token));
        await entry.click();
        await button("批准请求").waitFor();
        await checkLayout(page, "review");
        await button("批准请求").click();
        await verify("批准");
        await button("批准请求").waitFor({ state: "hidden" });
        assert.equal((await (await api(token, "operations/" + operationId)).json()).state, "done");
        assert.equal((await api(token, "groups/automation")).status, 200);
        await checkLayout(page, "detail");
        mark("deny a second MCP draft without changing the group directory");
        const rejected = await api(token, "groups", { key: "denied-change", name: "不执行的变更" });
        assert.equal(rejected.status, 202);
        const denied = await rejected.json();
        await page.reload();
        await button("拒绝").click();
        await verify("拒绝");
        await button("拒绝").waitFor({ state: "hidden" });
        assert.equal(
          (await (await api(token, "operations/" + denied.operationId)).json()).state,
          "denied",
        );
        assert.equal((await api(token, "groups/denied-change")).status, 404);

        mark("narrow permissions in the mobile editor");
        assert.equal(
          (await api(token, "groups", { key: "not-applied", name: "未批准的请求" })).status,
          202,
        );
        await page.reload();
        await button("批准请求").waitFor();
        await page.setViewportSize({ width: 390, height: 844 });
        await button("编辑权限").click();
        await expect(button("保存更改")).toBeDisabled();
        await page.locator("#pat-name").fill("桌面助手 2");
        await button("保存更改").click();
        await page.getByText(/权限和待确认的请求保持不变/).waitFor();
        await verify("保存");
        await expect(button("编辑权限")).toBeEnabled();
        await button("批准请求").waitFor();
        await button("编辑权限").click();
        await expect(page.locator("#pat-name")).toHaveValue("桌面助手 2");
        await page.locator("#pat-permission").selectOption("read");
        await page.locator("#pat-permission").selectOption("custom");
        await title("自定义权限");
        const groups = page.getByRole("checkbox", { name: /查看权限组/ });
        await expect(groups).toBeChecked();
        await groups.uncheck();
        await button("应用权限").click();
        await expect(page.locator("#pat-permission")).toHaveValue("custom");
        await page.locator(".pat-advanced").click();
        await expect(page.locator("#pat-sources")).toBeDisabled();
        await checkLayout(page, "editor");
        await page.setViewportSize({ width: 390, height: 844 });
        await page.getByText(/1 项待确认的请求将失效/).waitFor();
        await button("保存更改").click();
        await page
          .locator('[role="dialog"]')
          .getByText(/1 项待确认的请求将失效/)
          .waitFor();
        const releaseRead = Promise.withResolvers<void>();
        const reread = page.waitForRequest(
          (req) => req.method() === "GET" && req.url().includes("/api/v1/admin/tokens/"),
        );
        await page.route(
          "**/api/v1/admin/tokens/*",
          async (route) => {
            if (route.request().method() === "GET") await releaseRead.promise;
            await route.continue();
          },
          { times: 2 },
        );
        try {
          await verify("保存");
          await reread;
          await expect(button("编辑权限")).toBeDisabled();
        } finally {
          releaseRead.resolve();
        }
        await expect(button("编辑权限")).toBeEnabled();
        await expect(button("批准请求")).toHaveCount(0);
        await button("编辑权限").click();
        await expect(page.locator("#pat-permission")).toHaveValue("custom");
        await expect(button("保存更改")).toBeDisabled();
        await button("取消").click();
        await expect(button("编辑权限")).toBeEnabled();
        assert.equal((await api(token, "groups")).status, 403);
        assert.equal((await api(token, "apps")).status, 200);
        assert.equal(
          (await api(token, "groups", { key: "forbidden", name: "权限已缩小" })).status,
          403,
        );
        await page.setViewportSize({ width: 1440, height: 960 });
        mark("rotate, pause, resume and revoke");
        async function change(name: string) {
          const target = name === "轮换" || name === "撤销" ? name + "令牌" : name;
          await button(target).click();
          await button("确认" + name).click();
          await verify(name);
        }
        await change("轮换");
        await title("令牌已轮换");
        const next = await valueOnce();
        assert.ok(token !== next);
        assert.equal((await api(token, "me")).status, 401);
        assert.equal((await api(next, "me")).status, 200);
        await page.goto(tokens);
        await entry.click();
        await page.setViewportSize({ width: 390, height: 844 });
        mark("24-hour overlap, pause and revoke both generations");
        await button("轮换令牌").click();
        await page.getByRole("radio", { name: /最多保留 24 小时/ }).check();
        await button("确认轮换").click();
        await verify("轮换");
        await title("令牌已轮换");
        const newest = await valueOnce();
        assert.ok(newest !== next);
        for (const value of [next, newest]) assert.equal((await api(value, "me")).status, 200);
        await page.goto(tokens);
        await entry.click();
        await page.getByText(/旧令牌过渡期截至/).waitFor();
        await change("暂停");
        await button("恢复").waitFor();
        assert.equal((await api(next, "me")).status, 401);
        assert.equal((await api(newest, "me")).status, 401);
        await change("恢复");
        await button("暂停").waitFor();
        assert.equal((await api(next, "me")).status, 200);
        assert.equal((await api(newest, "me")).status, 200);
        await change("撤销");
        await button("撤销令牌").waitFor({ state: "detached" });
        assert.equal((await api(next, "me")).status, 401);
        assert.equal((await api(newest, "me")).status, 401);
        mark("lost response: one issuance, read-only recovery");
        await page.goto(tokens + "/new");
        await page.locator("#pat-name").fill("核对结果");
        await button("创建令牌").click();
        await title("确认身份");
        let issuedCount = 0;
        let sentKey: string | undefined;
        page.on("response", (response) => {
          if (
            response.url().endsWith("/admin/tokens") &&
            response.request().method() === "POST" &&
            response.status() === 201
          ) {
            issuedCount++;
            sentKey = response.request().headers()["idempotency-key"];
          }
        });
        // Complete the server transaction and simulate a transport failure before
        // the UI sees the body. Use the browser's loopback TLS resolver throughout.
        await page.evaluate(() => {
          const original = window.fetch.bind(window);
          window.fetch = async (...args: Parameters<typeof fetch>) => {
            const response = await original(...args);
            if (response.url.endsWith("/admin/tokens") && response.status === 201) {
              await response.body?.cancel();
              throw new TypeError("Test response unavailable");
            }
            return response;
          };
        });
        const receipt = page.waitForResponse((r) => r.url().endsWith("/admin/tokens/receipt"));
        await verify("创建");
        await title("核对操作结果");
        const recovery = await receipt;
        assert.ok(sentKey && recovery.request().headers()["idempotency-key"] === sentKey);
        assert.ok(!(await recovery.text()).includes("seer_pat_"));
        const recovered = await recovery.json();
        assert.equal(recovery.status(), 200);
        assert.equal(recovered.confirmed, true);
        assert.equal(recovered.action, "token.create");
        assert.ok(/^[a-f0-9-]{36}$/.test(recovered.tokenId));
        await expect(page.locator("#pat-name")).toBeDisabled();
        await page
          .locator('[role="dialog"] a[href="/admin/tokens/' + recovered.tokenId + '"]')
          .filter({ hasText: "查看令牌" })
          .click();
        await button("撤销令牌").waitFor();
        assert.equal(issuedCount, 1);
        const count = await db.pool.query(
          "SELECT count(*)::integer AS n FROM personal_token WHERE name=$1",
          ["核对结果"],
        );
        assert.equal(count.rows[0].n, 1);
        assert.deepEqual(failures, []);
        assert.deepEqual(sent, []);
        console.info(
          "PASS private console, delayed proof and cancellation, PAT lifecycle, local-only MCP, Agent, management approvals, 360/390/768/1440",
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
main().catch((e) => {
  console.error(
    "FAIL management lab",
    phase,
    e.name,
    String(e.message)
      .replace(/seer_pat_[A-Za-z0-9_-]+/g, "[redacted]")
      .split("\n")
      .slice(0, 4)
      .join(" ")
      .slice(0, 420),
  );
  process.exitCode = 1;
});
