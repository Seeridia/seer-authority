import assert from "node:assert/strict";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";
import type { Browser } from "@playwright/test";
import type { Person } from "../tests/support/fixtures";
import type { Lab } from "../tests/support/https";

// Runs outside Next.js. Only this disposable browser knows the synthetic
// credentials and only the two real identity forms are eligible for autofill.
export async function demonstrate(
  browser: Browser,
  lab: Lab,
  reader: Person,
  manager: Person,
  smoke: boolean,
  latestMail: () => Promise<{ url?: string; code?: string; to: string } | undefined>,
) {
  const page = await browser.newPage({ viewport: { width: 1120, height: 800 } });
  page.setDefaultTimeout(8000);
  let person: Person | undefined = manager;
  let lastStep = -1;
  let demoEmail = "";
  page.on("request", (req) => {
    const url = new URL(req.url());
    if (
      url.origin === lab.origin &&
      url.pathname === "/api/v1/identity/email/start" &&
      req.method() === "POST"
    )
      demoEmail = String(req.postDataJSON().email ?? "")
        .trim()
        .toLowerCase();
  });
  const controller = new AbortController();
  const stop = () => controller.abort();
  page.once("close", stop);
  process.once("SIGINT", stop);
  process.once("SIGTERM", stop);
  const allowed = new Set([lab.origin, lab.manager, lab.reader]);
  await page.route("**/*", (route) =>
    allowed.has(new URL(route.request().url()).origin) ? route.continue() : route.abort(),
  );

  async function fill() {
    const location = page.url();
    const { origin, pathname } = new URL(location);
    if (origin !== lab.origin || !person) return;
    if (pathname === "/sign-in" && new URL(location).searchParams.has("flow")) {
      await page.getByRole("button", { name: "使用用户名和密码" }).click();
      if (page.url() !== location) return;
      await page.locator("#email").fill(person.email);
      if (page.url() === location) await page.locator("#password").fill(person.password);
    }
    if (pathname === "/challenge" && person.totp) {
      const remaining = (lastStep + 1) * 30_000 - Date.now();
      if (remaining >= 0) {
        if (!smoke) console.log("上一个验证码已填过，正在等下一组数字。");
        await delay(remaining + 150, undefined, { signal: controller.signal });
      }
      if (page.url() !== location) return;
      const timestamp = Date.now();
      lastStep = Math.floor(timestamp / 30_000);
      await page.locator("#code").fill(person.totp.generate({ timestamp }));
    }
  }
  page.on(
    "domcontentloaded",
    () =>
      void fill().catch(() => {
        if (!controller.signal.aborted && !smoke)
          console.log("表单已切换或过期，可从终端重新进入应用。");
      }),
  );

  async function command(value: string) {
    switch (value.trim().toLowerCase()) {
      case "1":
      case "2":
        person = value.trim() === "1" ? reader : manager;
        await page.goto(`${lab.reader}/login?prompt=login`);
        break;
      case "a":
        await page.goto(`${lab.reader}/login`);
        break;
      case "b":
        await page.goto(`${lab.manager}/login`);
        break;
      case "c":
        await page.goto(lab.origin);
        break;
      case "l":
        person = undefined;
        await page.goto(`${lab.origin}/sign-in`);
        break;
      case "m": {
        person = undefined;
        const mail = await latestMail();
        if (mail?.url && new URL(mail.url).origin === lab.origin) await page.goto(mail.url);
        else if (
          mail?.code &&
          mail.to === demoEmail &&
          new URL(page.url()).origin === lab.origin &&
          (await page.getByRole("heading", { name: "查看邮箱" }).isVisible())
        )
          await page.locator("#code").fill(mail.code);
        else if (!smoke) console.log("暂无可打开的测试邮件。请使用 @example.test 邮箱。");
        break;
      }
      case "q":
        stop();
        break;
      default:
        console.log("请选择 1、2、a、b、c、l、m 或 q。");
    }
  }
  try {
    const loginFirst = process.argv.includes("--login");
    await command(loginFirst ? "l" : "2");
    if (smoke) {
      if (loginFirst) {
        await page.locator("#address:enabled").waitFor();
        assert.equal(await page.locator("#address").inputValue(), "");
        await command("2");
      }
      await page.waitForFunction(() =>
        Boolean(document.querySelector<HTMLInputElement>("#password")?.value),
      );
      await page.getByRole("button", { name: "登录", exact: true }).click();
      await page.getByRole("button", { name: "验证", exact: true }).click();
      await page.getByRole("button", { name: /^(允许并继续|继续登录)$/ }).waitFor();
      if (await page.getByRole("switch", { name: "名称和头像" }).count())
        await page.getByRole("switch", { name: "名称和头像" }).check();
      await page.getByRole("button", { name: "允许并继续" }).click();
      await page.waitForURL(`${lab.reader}/account`);
      assert.equal(await page.locator("body").innerText(), "authorized");
      await command("c");
      await page.getByRole("button", { name: "退出", exact: true }).click();
      await page.getByRole("button", { name: "退出当前设备" }).click();
      await page.waitForURL(`${lab.origin}/sign-in`);
      await command("l");
      await page.locator("#address").fill("demo@example.test");
      await page.getByRole("button", { name: "发送验证码" }).click();
      await page.getByRole("heading", { name: "查看邮箱" }).waitFor();
      await command("m");
      await page.getByRole("button", { name: "验证并继续", exact: true }).click();
      await page.locator("#username").fill("demo_member");
      await page.getByRole("button", { name: "创建账户" }).click();
      await page.getByRole("button", { name: "进入个人中心" }).click();
      await page.waitForURL((url) => url.pathname === "/account/overview");
      assert.equal(new URL(page.url()).hash, "");
      console.log("PASS demo autofill, authorization, logout, fresh sign-in and local test inbox");
      return;
    }
    console.log(
      [
        "SEER 本地演示已启动。所有身份在本次运行结束后删除。",
        "从终端选择测试账号进入应用时，演示器会自动填写密码与验证码。",
        loginFirst
          ? "已打开空白登录页，请用虚构的 @example.test 邮箱体验注册。"
          : "在终端输入命令并按回车。首次使用管理员账号进入读者端。",
        "1 普通账号重新登录    2 管理员重新登录",
        "a 读者端    b 管理端    c 身份中心与退出    q 结束",
        "l 空白登录页    m 填入当前邮箱验证码或打开测试邮件链接",
        "可使用 demo@example.test 等合成地址，所有邮件仅投递到本机。",
        "authorized 表示获准，denied 表示被拒绝。授权流程限时 10 分钟，动态码每 30 秒更新。",
      ].join("\n"),
    );
    const terminal = createInterface({
      input: process.stdin,
      output: process.stdout,
      signal: controller.signal,
    });
    terminal.on("SIGINT", stop);
    try {
      for await (const line of terminal) {
        if (controller.signal.aborted) break;
        await command(line);
      }
    } finally {
      terminal.close();
    }
  } finally {
    stop();
    process.off("SIGINT", stop);
    process.off("SIGTERM", stop);
  }
}
