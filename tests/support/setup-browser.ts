import assert from "node:assert/strict";
import { expect, type Page, type Request } from "@playwright/test";
import type { Pool } from "pg";

type Capture = (page: Page, name: string) => Promise<void>;
const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

export async function exerciseCopyRecovery(page: Page, label: string, text: string) {
  // Simulate a blocked clipboard in this document only. Never write to the host clipboard.
  await page.evaluate(() => {
    let value = "";
    let denied = true;
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: {
        async writeText(next: string) {
          if (denied) {
            denied = false;
            throw new DOMException("Clipboard blocked", "NotAllowedError");
          }
          value = next;
        },
        async readText() {
          return value;
        },
      },
    });
  });
  const copy = button(page, label);
  try {
    await copy.click();
    await page.getByText(/无法访问剪贴板/).waitFor();
    await expect(copy).toBeFocused();
    const selection = () => page.evaluate(() => window.getSelection()?.toString());
    assert.equal(await selection(), text);
    await page.evaluate(() => window.getSelection()?.removeAllRanges());
    await button(page, "选择文本").click();
    assert.equal(await selection(), text);
    await copy.click();
    await expect(button(page, "选择文本")).toHaveCount(0);
    assert.equal(await page.evaluate(() => navigator.clipboard.readText()), text);
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
  } finally {
    await page.evaluate(() => Reflect.deleteProperty(navigator, "clipboard"));
  }
}

export async function startEnvironment(page: Page, production: string) {
  const path = new URL("/admin/setup", page.url());
  path.search = new URLSearchParams({
    app: production,
    step: "connect",
    mode: "embedded",
    front: "vue",
    back: "fastapi",
  }).toString();
  await page.goto(path.href);
  await button(page, "管理环境").click();
  await page.getByRole("heading", { name: "管理环境", level: 1 }).waitFor();
  await button(page, "登记新环境").click();
  const dialog = page.getByRole("dialog", { name: "登记新环境" });
  await expect(dialog.locator("#app-key")).toBeDisabled();
  await expect(dialog.locator("#app-key")).toHaveValue("workspace");
  await expect(dialog.locator("#app-environment")).toHaveValue("");
  await expect(dialog.locator("#app-name")).toHaveValue("Workspace production");
  await expect(dialog.locator("#app-url")).toHaveValue("");
  await page.keyboard.press("Escape");
  await expect(button(page, "登记新环境")).toBeFocused();
  await page.getByRole("checkbox", { name: "显示名称", exact: true }).uncheck();
  await button(page, "登记新环境").click();
  await expect(dialog.locator("#app-name")).toHaveValue("");
}

export async function exerciseEnvironmentHistory(page: Page, production: string, staging: string) {
  const setup = new URL("/admin/setup", page.url());
  setup.search = new URLSearchParams({ app: staging, mode: "oidc", step: "check" }).toString();
  await page.goto(setup.href);
  await expect(button(page, "启用应用")).toBeEnabled();
  setup.search = new URLSearchParams({
    app: production,
    mode: "embedded",
    step: "connect",
    front: "vue",
    back: "fastapi",
    environments: "1",
  }).toString();
  await page.goto(setup.href);
  await page.getByRole("button", { name: /staging\.example\.test/ }).click();
  await button(page, "启用应用").click();
  const dialog = page.getByRole("dialog", { name: "启用应用？" });
  await dialog.getByText(staging, { exact: true }).waitFor();
  await page.goBack();
  await page.getByRole("heading", { name: "管理环境", level: 1 }).waitFor();
  assert.equal(new URL(page.url()).searchParams.get("app"), production);
  await expect(dialog).toHaveCount(0);
  await page.goForward();
  await expect(button(page, "启用应用")).toBeEnabled();
  assert.equal(new URL(page.url()).searchParams.get("app"), staging);
  await expect(dialog).toHaveCount(0);
  console.log("PASS switching environments dismisses the abandoned activation confirmation");
}

export async function exercisePresetSetup(page: Page, client: string) {
  const url = new URL("/admin/setup", page.url());
  url.search = new URLSearchParams({ app: client, step: "method", mode: "oidc" }).toString();
  await page.goto(url.href);
  await page.getByText("部署预设 · 只读", { exact: true }).waitFor();
  await expect(button(page, "更换应用图标")).toHaveCount(0);
  await page.getByRole("link", { name: "查看预设与环境" }).click();
  await page.getByText(/预设中没有可用的回调地址/).waitFor();
  await expect(button(page, "登记新环境")).toHaveCount(0);
  await page.getByRole("link", { name: "查看接入配置" }).click();
  await expect(button(page, "更换应用图标")).toBeEnabled();
  await expect(button(page, "编辑配置")).toBeEnabled();
  await page.goto(url.href);
  await button(page, "管理环境").waitFor();
  await page.evaluate(() => {
    const save = Storage.prototype.setItem;
    Object.defineProperty(Storage.prototype, "setItem", {
      configurable: true,
      value(key: string, value: string) {
        if (this === sessionStorage && key.startsWith("seer.setup."))
          throw new DOMException("Storage unavailable", "QuotaExceededError");
        save.call(this, key, value);
      },
    });
  });
  await page.getByRole("radio", { name: "托管登录" }).check();
  await page.getByText(/浏览器无法保存接入进度/).waitFor();
  await page.reload();
  await expect(page.getByRole("radio", { name: "托管登录" })).toBeChecked();
  await expect(page.getByText(/浏览器无法保存接入进度/)).toHaveCount(0);
  console.log("PASS deployment preset and preserving the wizard URL without session storage");
}

export async function exerciseEnvironments(
  page: Page,
  production: string,
  staging: string,
  capture: Capture,
) {
  const path = new URL("/admin/setup", page.url());
  path.search = new URLSearchParams({
    app: staging,
    step: "access",
    mode: "redirect",
    front: "react",
    back: "next",
    theme: "dark",
    locale: "en",
  }).toString();
  await page.goto(path.href);
  const manage = button(page, "管理环境");
  await manage.waitFor();
  const saved = page.url();
  await manage.click();
  const heading = page.getByRole("heading", { name: "管理环境", level: 1 });
  await heading.waitFor();
  await page.reload();
  await heading.waitFor();
  const environments = page.url();
  const destination = page.getByRole("combobox", { name: "复制到" });
  await expect(destination.locator("option")).toHaveCount(2);
  const nameBox = await page.getByRole("checkbox", { name: "显示名称", exact: true }).boundingBox();
  const nameStart = await page.getByText("显示名称", { exact: true }).evaluate((node) => {
    const text = document.createRange();
    text.selectNodeContents(node);
    return text.getBoundingClientRect().left;
  });
  assert.ok(nameBox && nameStart > nameBox.x + nameBox.width && nameStart - nameBox.x < 48);
  await capture(page, "environments-360");
  await button(page, "登记新环境").scrollIntoViewIfNeeded();
  await capture(page, "environment-add-360");
  await page.getByRole("button", { name: /production\.example\.test/ }).click();
  await page.getByRole("heading", { name: "凭据与配置", level: 1 }).waitFor();
  let active = new URL(page.url()).searchParams;
  assert.equal(active.get("app"), production);
  assert.equal(active.get("mode"), "embedded");
  assert.equal(active.get("front"), "vue");
  assert.equal(active.get("back"), "fastapi");
  await page.goBack();
  await expect(page).toHaveURL(environments);
  await heading.waitFor();
  await page.setViewportSize({ width: 1440, height: 960 });
  await destination.selectOption(production);
  await button(page, "复制并检查").waitFor();
  await expect(page.getByRole("checkbox", { name: /框架与版本/ })).toBeChecked();
  await expect(page.getByRole("checkbox", { name: /组件外观与语言/ })).not.toBeChecked();
  await capture(page, "environment-copy");
  const writes: string[] = [];
  const record = (req: Request) => {
    if (req.url().includes("/admin/clients") && req.method() !== "GET") writes.push(req.method());
  };
  page.on("request", record);
  await button(page, "复制并检查").click();
  await page.getByRole("heading", { name: "凭据与配置", level: 1 }).waitFor();
  await page.getByRole("link", { name: /React \+ Next\.js 接入文档/ }).waitFor();
  active = new URL(page.url()).searchParams;
  assert.equal(active.get("app"), production);
  assert.equal(active.get("mode"), "redirect");
  assert.equal(active.get("back"), "next");
  assert.equal(active.get("theme"), "light");
  assert.equal(active.get("locale"), "zh-CN");
  await page.goBack();
  await heading.waitFor();
  await button(page, "返回接入").click();
  await page.getByRole("heading", { name: "访问策略", level: 1 }).waitFor();
  const restored = new URL(page.url());
  const before = new URL(saved);
  for (const [key, value] of before.searchParams)
    assert.equal(restored.searchParams.get(key), value);
  assert.ok(!restored.searchParams.has("environments"));
  page.off("request", record);
  assert.deepEqual(writes, []);
  console.log(
    "PASS application environments, registration defaults, history and SDK preference isolation",
  );
}

// Use the registration already made through the console. Only the disposable
// fixture clock changes here; the normal delivery job still has to approve it.
export async function exerciseExpiredDelivery(
  page: Page,
  pool: Pool,
  operationId: string,
  capture: Capture,
) {
  const {
    rows: [approval],
  } = await pool.query("select expires_at from admin_operation where id=$1", [operationId]);
  await pool.query("update admin_operation set expires_at=now()+interval '4 seconds' where id=$1", [
    operationId,
  ]);
  try {
    await page.reload();
    const credentials = page.locator("#client-credentials");
    await credentials.getByRole("button", { name: "复制交付命令" }).waitFor();
    await button(page, "交付记录").click();
    const dialog = page.getByRole("dialog", { name: "凭据交付记录" });
    const status = dialog.locator("dd").getByRole("status");
    await expect(status).toHaveText("待交付");
    await expect(status).toHaveText("审批已过期", { timeout: 7000 });
    await dialog.getByText(/停用应用并撤销现有授权/).waitFor();
    assert.equal(await dialog.getByRole("button", { name: /复制(核对|交付)命令/ }).count(), 0);
    await capture(page, "delivery-expired");
    await dialog.getByRole("button", { name: "返回" }).click();
    await credentials.getByText("审批已过期", { exact: true }).waitFor();
    await page.reload();
    await credentials.getByText("交付审批已过期", { exact: true }).waitFor();
    await expect(credentials.getByRole("link", { name: /查看终止交付/ })).toHaveAttribute(
      "href",
      /manage\/#delivery-recovery$/,
    );
    assert.equal(await button(page, "复制交付命令").count(), 0);
    assert.ok(await button(page, "启用应用").isDisabled());
  } finally {
    await pool.query("update admin_operation set expires_at=$1 where id=$2", [
      approval.expires_at,
      operationId,
    ]);
  }
}

export async function exerciseServiceRotation(
  page: Page,
  pool: Pool,
  clientId: string,
  capture: Capture,
) {
  const previous = await pool.query<{ key_hash: string }>(
    "update service_binding set disabled=true where client_id=$1 and not disabled returning key_hash",
    [clientId],
  );
  try {
    assert.equal(previous.rowCount, 1);
    await button(page, "检查接入").click();
    const rotate = page.getByRole("link", { name: "前往轮换凭据" });
    await expect(rotate).toHaveAttribute("href", /#client-credentials$/);
    await expect(page.getByRole("link", { name: "核对接入配置" })).toHaveCount(0);
    await capture(page, "service-credential-360");
    await rotate.click();
    await expect(button(page, "轮换凭据")).toBeEnabled();
    await expect(button(page, "停用应用")).toBeEnabled();
    assert.equal(new URL(page.url()).hash, "#client-credentials");
    await button(page, "轮换凭据").click();
    const review = page.getByRole("dialog", { name: "申请轮换凭据？" });
    await review.getByText(clientId, { exact: true }).waitFor();
    await review.getByText("staging", { exact: true }).waitFor();
    await review.getByText("https://staging.example.test/auth/callback", { exact: true }).waitFor();
    await capture(page, "rotation-360");
    await page.keyboard.press("Escape");
    await expect(button(page, "轮换凭据")).toBeFocused();
  } finally {
    await pool.query("update service_binding set disabled=false where key_hash=any($1::text[])", [
      previous.rows.map((binding) => binding.key_hash),
    ]);
  }
}

export async function exerciseSetupHistory(page: Page, capture: Capture) {
  const connect = page.url();
  await button(page, "查看访问策略").click();
  await button(page, "接入方式").click();
  await page.getByRole("radio", { name: "托管登录" }).check();
  const guide = page.getByRole("link", { name: /Vue \+ FastAPI 接入文档/ });
  await expect(guide).toHaveAttribute("href", /mode=redirect/);
  const current = page.url();
  await button(page, "登记新应用").click();
  const field = page.locator("#app-name");
  await field.fill("尚未提交的应用名称");
  await page.evaluate(() => history.back());
  await button(page, "继续填写").waitFor();
  assert.equal(page.url(), current);
  await capture(page, "registration-back");
  await button(page, "继续填写").click();
  await expect(field).toHaveValue("尚未提交的应用名称");
  await expect(field).toBeFocused();
  await page.evaluate(() => history.back());
  await button(page, "放弃修改").click();
  await expect(page).toHaveURL(connect);
  await page.getByRole("heading", { name: "凭据与配置", level: 1 }).waitFor();
  await expect(field).toHaveCount(0);
  await expect(guide).toHaveAttribute("href", /mode=embedded/);
}
