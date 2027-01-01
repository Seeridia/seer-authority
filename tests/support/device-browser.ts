import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium, type Page } from "@playwright/test";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { deployLabClients, registerClient, registerUser } from "./fixtures";
import { type Lab, laboratory } from "./https";
import { testDatabase } from "./postgres";
import { startSite } from "./site";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

export async function logoutReceipts(page: Page, action: string, apps: Record<string, string>) {
  await page.getByRole("dialog").waitFor({ state: "detached" });
  await page.getByText("已结束所选访问。无法确认应用内是否已退出。", { exact: true }).waitFor();
  await page.getByRole("heading", { name: "应用通知" }).waitFor();
  const rows = page
    .locator('.ac-rows[aria-live="polite"][aria-busy="false"] .ac-row')
    .filter({ hasText: action });
  await rows.first().waitFor();
  const [refresh] = await Promise.all([
    page.waitForResponse(new URL("/api/v1/me/logout-notices", page.url()).href),
    button(page, "刷新进度").click(),
  ]);
  assert.equal(refresh.status(), 200);
  for (const [name, site] of Object.entries(apps)) {
    const row = rows.filter({ has: page.getByText(name, { exact: true }) });
    await row.getByText(new URL(site).host, { exact: true }).waitFor();
    await row.getByText(/^(等待确认|已收通知)$/).waitFor();
  }
  assert.equal(await rows.count(), Object.keys(apps).length);
}

export async function appLogin(page: Page, site: string, consent = false) {
  await page.goto(`${site}/login${consent ? "" : "?prompt=none"}`);
  if (consent) {
    await button(page, "允许并继续").waitFor();
    const profile = page.getByRole("switch", { name: "名称和头像" });
    if (await profile.count()) await profile.check();
    await button(page, "允许并继续").click();
  }
  await page.waitForURL(`${site}/account`);
  assert.equal(await page.locator("body").innerText(), "authorized");
}

// /account can serve cached reads. /live checks the grant on every request.
async function live(page: Page, site: string, status: number) {
  assert.equal((await page.goto(`${site}/live`))?.status(), status, new URL(site).host);
}

async function exerciseScopes(here: Page, target: Page, other: Page, lab: Lab, password: string) {
  const { reader: blog, manager: notes, origin } = lab;
  await appLogin(target, blog, true);
  await appLogin(target, notes, true);
  await appLogin(other, blog);
  await appLogin(here, blog);
  await here.goto(`${origin}/account/sessions`);
  const dialog = here.getByRole("dialog");
  const device = here.locator(".ac-device").filter({ hasText: "Firefox · Windows" });
  const blogRow = device.getByRole("button", { name: /^Blog.*退出应用/ });
  const notesRow = device.getByRole("button", { name: /^Notes.*退出应用/ });
  await notesRow.waitFor();
  await blogRow.click();
  await dialog.getByRole("heading", { name: "退出 Blog？", exact: true }).waitFor();
  await dialog
    .getByText(/只结束这台设备上 Blog 的访问.*其他设备、其他应用和资料授权均不受影响/)
    .waitFor();
  await dialog
    .locator("dt")
    .filter({ hasText: /^Firefox · Windows · / })
    .waitFor();
  await dialog
    .locator("dd")
    .filter({ hasText: /^Blog$/ })
    .waitFor();
  await button(here, "退出 Blog").click();
  await dialog.getByText(/仅结束 Firefox · Windows 上 Blog 的访问/).waitFor();
  await here.locator("#proof-pw").fill(password);
  await button(here, "验证并退出").click();
  await logoutReceipts(here, "结束应用访问", { Blog: blog });
  await blogRow.waitFor({ state: "detached" });
  await notesRow.waitFor();
  await live(target, blog, 403);
  await live(target, notes, 200);
  await target.goto(`${origin}/account/sessions`);
  await target.getByRole("button", { name: /^Firefox · Windows.*本机.*1 个应用/ }).waitFor();
  await live(other, blog, 200);
  await live(here, blog, 200);
  await here.goto(`${origin}/account/sessions`);
  await button(here, "退出其他设备").click();
  await dialog.getByRole("heading", { name: "退出其他设备？", exact: true }).waitFor();
  await dialog
    .getByText(/本机保持登录。其他所有设备都将退出 SEER，关联应用的访问也会结束/)
    .waitFor();
  assert.equal(await dialog.locator("dt").count(), 2);
  for (const [label, name] of [
    ["Firefox · Windows", "Notes"],
    ["Chrome · Android", "Blog"],
  ] as const) {
    await dialog
      .locator("dl > div")
      .filter({ hasText: label })
      .getByText(name, { exact: true })
      .waitFor();
  }
  await button(here, "确认退出").click();
  await dialog.getByText(/退出本机以外的所有设备（共 2 个登录会话）/).waitFor();
  await here.locator("#proof-pw").fill(password);
  await button(here, "验证并退出").click();
  await logoutReceipts(here, "退出其他设备", { Blog: blog, Notes: notes });
  await here.getByText("没有其他已登录的设备").waitFor();
  assert.equal(await button(here, "退出其他设备").count(), 0);
  await live(target, notes, 403);
  await live(other, blog, 403);
  for (const page of [target, other]) {
    await page.goto(`${origin}/account/security`);
    await page.waitForURL(`${origin}/sign-in`);
  }
  await live(here, blog, 200);
  await here.goto(`${origin}/account/sessions`);
  await here.getByText("没有其他已登录的设备").waitFor();
  await here.getByRole("button", { name: /^Chrome · .*本机.*1 个应用/ }).waitFor();
  await here.getByRole("button", { name: /^Blog.*退出应用/ }).waitFor();
  console.log("PASS W20 single-app and other-device logout, live grants and per-app receipts");
}

// The account lab's second client requires an admin group and MFA. Use the SSO
// lab's two ordinary clients without changing that policy or the account under test.
export async function deviceScopes(
  login: (page: Page, email: string, password: string) => Promise<void>,
) {
  const db = await testDatabase();
  try {
    await migrateDatabase(db.pool);
    const lab = await laboratory();
    try {
      const { origin, serviceOrigin } = lab;
      const secret = randomBytes(32).toString("hex");
      const server = createAuthority(db.pool, { origin, serviceOrigin, secret });
      const person = await registerUser(server, "devices");
      const blog = await registerClient(server, person, "reader", lab.reader);
      const notes = await registerClient(server, person, "reader", lab.manager);
      await server.auth.api.signOut({ headers: new Headers({ cookie: person.cookie }) });
      await lab.start(db.url, secret, await deployLabClients(server, { blog, notes }));
      await startSite(lab, blog);
      await startSite(lab, notes);
      const systemChrome =
        process.platform === "darwin" && existsSync("/Applications/Google Chrome.app");
      const browser = await chromium.launch({
        args: lab.args,
        channel:
          process.env.P0_BROWSER ||
          (!existsSync(chromium.executablePath()) && systemChrome ? "chrome" : undefined),
      });
      try {
        async function device(userAgent?: string) {
          const page = await browser.newPage({ userAgent });
          page.setDefaultTimeout(6500);
          await page.goto(`${origin}/sign-in`);
          await login(page, person.email, person.password);
          await page.waitForURL(`${origin}/account/overview`);
          return page;
        }
        const here = await device();
        const target = await device("Mozilla/5.0 (Windows NT 10.0) Firefox/130.0");
        const other = await device("Mozilla/5.0 (Linux; Android 14) Chrome/130.0.0.0");
        await exerciseScopes(here, target, other, lab, person.password);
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
