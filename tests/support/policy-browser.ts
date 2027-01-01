import assert from "node:assert/strict";
import type { Page } from "@playwright/test";

const button = (page: Page, name: string) => page.getByRole("button", { name, exact: true });

type Capture = (page: Page, name: string) => Promise<void>;

export async function exerciseOrder(page: Page, capture: Capture) {
  const first = "暂停访问";
  const second = "开放访问";
  const list = page.getByRole("list", { name: "策略执行顺序" });
  const rows = list.getByRole("listitem");
  const assertOrder = async (top: string, bottom: string) => {
    assert.equal(await rows.count(), 2);
    assert.ok((await rows.first().innerText()).includes(top));
    assert.ok((await rows.last().innerText()).includes(bottom));
  };
  for (const [name, effect] of [
    [first, "阻止"],
    [second, "允许"],
  ] as const) {
    await button(page, "添加策略").click();
    await page.getByLabel("策略名称", { exact: true }).fill(name);
    await button(page, effect).click();
    await button(page, "选择条件").first().click();
    const picker = page.getByRole("dialog", { name: "选择条件" });
    await picker.getByRole("checkbox", { name: "所有已启用账户" }).check();
    await picker.getByRole("button", { name: "完成", exact: true }).click();
    await button(page, "加入草稿").click();
    await list.getByText(name, { exact: true }).waitFor();
  }
  await assertOrder(first, second);
  const size = page.viewportSize();
  assert.ok(size);
  const restore = button(page, "还原顺序");
  const changed = page.getByText(/顺序调整会改变 [1-9]\d* 个账户的访问权限/);
  await page.setViewportSize({ width: 360, height: 844 });
  const actions = button(page, "更多操作 · " + second);
  await actions.click();
  const menu = page.getByRole("dialog", { name: second });
  await menu.waitFor();
  const rect = await menu.boundingBox();
  assert.ok(rect && rect.y + rect.height > 800 && rect.y > 0);
  await capture(page, "policy-menu-360");
  await menu.getByRole("button", { name: "取消" }).click();
  await actions.and(page.locator(":focus")).waitFor();
  await assertOrder(first, second);
  await actions.click();
  await button(page, "上移一位").click();
  await changed.waitFor();
  await assertOrder(second, first);
  await list.evaluate((node) => node.scrollIntoView({ block: "start" }));
  const review = button(page, "检查影响");
  await review.click({ trial: true, timeout: 2000 });
  const controls = await review.boundingBox();
  const navigation = await page.getByRole("navigation", { name: "管理快捷导航" }).boundingBox();
  assert.ok(controls && navigation && controls.y + controls.height < navigation.y);
  await capture(page, "policy-moved-360");
  await restore.click();
  await assertOrder(first, second);
  assert.equal(await restore.count(), 0);
  await page.setViewportSize(size);
  const grip = button(page, "调整 " + second + " 顺序");
  await grip.press("ArrowUp");
  await changed.waitFor();
  await assertOrder(second, first);
  await grip.and(page.locator(":focus")).waitFor();
  await list.evaluate((node) => node.scrollIntoView({ block: "center" }));
  await capture(page, "policy-moved-1280");
  await grip.press("ArrowDown");
  await assertOrder(first, second);
  await grip.dragTo(rows.first());
  await assertOrder(second, first);
  await button(page, "下移 " + second).click();
  await assertOrder(first, second);
  await button(page, "放弃更改").click();
  await list.waitFor({ state: "hidden" });
}

export async function exerciseSharedPolicy(page: Page, clientId: string, capture: Capture) {
  await page.goto(new URL("/admin/policies", page.url()).href);
  const name = "允许社区成员访问";
  const combo = (name: string) => page.getByRole("combobox", { name, exact: true });
  const risk = page.getByRole("status").filter({ hasText: "所有访问都将被拒绝" });
  await button(page, "创建策略").click();
  await combo("适用应用").selectOption({ label: "Blog" });
  await page.getByLabel("策略名称", { exact: true }).fill(name);
  await button(page, "选择条件").first().click();
  const dialog = page.getByRole("dialog", { name: "选择条件" });
  await dialog.getByRole("checkbox", { name: "所有已启用账户" }).check();
  await dialog.getByRole("button", { name: "完成", exact: true }).click();
  await button(page, "加入草稿").click();
  await button(page, "按应用管理").click();
  await combo("应用").selectOption(clientId);
  await combo("引用已有策略").selectOption({ label: name });
  await button(page, "返回目录").click();
  await button(page, name).click();
  const refs = await page.getByText(/^当前引用/).innerText();
  assert.match(refs, /Blog/);
  assert.match(refs, /Workspace production/);
  await button(page, "阻止").click();
  const preview = button(page, "预览影响");
  assert.ok(await preview.isDisabled());
  await page.getByRole("radio", { name: /只修改一个应用/ }).check();
  await combo("适用应用").selectOption({ label: "Blog" });
  await risk.waitFor();
  assert.match(await risk.innerText(), /Blog/);
  assert.doesNotMatch(await risk.innerText(), /Workspace production/);
  await preview.click();
  const affected = page.locator("#changes article");
  await affected.first().waitFor();
  assert.equal(await affected.filter({ hasText: "Workspace production" }).count(), 0);
  await button(page, "返回编辑").first().click();
  await page.getByRole("radio", { name: /修改原策略，影响全部 2 个应用/ }).check();
  assert.match(await risk.innerText(), /Workspace production/);
  await capture(page, "shared-policy");
  await button(page, "恢复原成员范围").click();
  assert.equal(await risk.count(), 0);
  assert.ok(await preview.isDisabled());
  await button(page, "阻止").click();
  await preview.click();
  await affected.filter({ hasText: "Workspace production" }).first().waitFor();
  await affected.filter({ hasText: "Blog" }).first().waitFor();
  assert.match(await risk.innerText(), /Workspace production/);
  const lost = Number(await page.locator("[data-loss]").innerText());
  assert.ok(lost > 0 && lost < (await affected.count()));
  await button(page, "发布策略").click();
  const confirm = page.getByRole("dialog", { name: "发布访问策略？" });
  await confirm.getByText(/所有人都将无法访问/).waitFor();
  for (const name of ["Blog", "Workspace production"])
    assert.ok((await confirm.innerText()).includes(name));
  await capture(page, "shared-risk");
  await confirm.getByRole("button", { name: "取消", exact: true }).click();
  await button(page, "返回编辑").first().click();
  await page.getByRole("radio", { name: /只修改一个应用/ }).check();
  await combo("适用应用").selectOption({ label: "Blog" });
  await button(page, "加入草稿").click();
  await button(page, "按应用管理").click();
  await combo("应用").selectOption({ label: "Board" });
  const copies = await combo("引用已有策略")
    .locator("option")
    .filter({ hasText: name })
    .allTextContents();
  assert.equal(copies.length, 2);
  assert.ok(copies.some((label) => label.includes("Blog")));
  assert.ok(copies.some((label) => label.includes("Workspace production")));
  assert.notEqual(copies[0], copies[1]);
  await button(page, "放弃更改").click();
  await button(page, "返回目录").click();
  await button(page, "创建策略").waitFor();
  assert.equal(await page.locator(".sa-catalog button").filter({ hasText: name }).count(), 0);
  console.log(
    "PASS shared rule, private copy, scope, risk, unique accounts, confirmation and restoration",
  );
}

// The same published application and account must be used to save the case
// and to test a proposed loss of access.
export async function exerciseRegression(
  page: Page,
  user: string,
  application: string,
  privateClient: string,
  nextTimeStep: () => Promise<string>,
  capture: Capture,
) {
  const { origin } = new URL(page.url());
  await page.goto(origin + "/admin/tests");
  const choice = (name: string) => page.getByRole("combobox", { name, exact: true });
  await choice("应用").selectOption(privateClient);
  await choice("账户").selectOption(user);
  assert.equal(await choice("网络").inputValue(), "unknown");
  assert.equal(await choice("本次双重验证").inputValue(), "unknown");
  await page.getByText(/待补充 · 网络环境、本次双重验证/).waitFor();
  await capture(page, "simulation-unknown");
  await page.locator("summary").filter({ hasText: "保存为回归用例" }).click();
  const save = button(page, "保存测试用例");
  assert.ok(await save.isDisabled());
  await choice("应用").selectOption(application);
  await button(page, "公网 · 未验证").click();
  assert.equal(await choice("预期结果").inputValue(), "");
  await choice("预期结果").selectOption("deny");
  const outcome = page.getByRole("status").filter({ hasText: /模拟与预期不符/ });
  await outcome.getByText(/无法发布/).waitFor();
  await capture(page, "simulation-mismatch");
  await choice("预期结果").selectOption("allow");
  await save.click();
  await button(page, "确认变更").click();
  await page.locator("#one-time").waitFor();
  await page.locator("#one-time").fill(await nextTimeStep());
  const saved = page.waitForResponse(
    (res) => res.url().endsWith("/admin/policies/tests") && res.request().method() === "PUT",
  );
  const reload = Promise.withResolvers<void>();
  await page.route(
    "**/api/v1/admin/policies",
    async (route) => {
      await reload.promise;
      await route.continue();
    },
    { times: 1 },
  );
  await button(page, "验证并确认").click();
  const response = await saved;
  try {
    const updating = button(page, "正在更新回归结果…");
    await updating.waitFor();
    assert.ok(await updating.isDisabled());
    assert.ok(await button(page, "回归测试").isDisabled());
  } finally {
    reload.resolve();
  }
  assert.equal(response.status(), 200);
  const [item] = response.request().postDataJSON().tests;
  assert.equal(item.expected, "allow");
  assert.equal(item.userId, user);
  assert.equal(item.clientId, application);
  assert.ok(item.name.trim());
  await button(page, "查看已保存的用例").click();
  await page.getByText("所有用例均已通过。", { exact: false }).waitFor();
  await capture(page, "regression-passed");
  await button(page, "返回模拟").click();
  await button(page, "查看已保存的用例").and(page.locator(":focus")).waitFor();

  await page.goto(origin + "/admin/clients/" + application + "?tab=access");
  await page.getByRole("radio", { name: "不允许访问", exact: true }).check();
  await page.getByText("所有访问都将被拒绝", { exact: true }).first().waitFor();
  await button(page, "检查影响").click();
  await page.getByText("所有访问都将被拒绝", { exact: true }).first().waitFor();
  await page.getByText(/有用例失败或条件未知，无法发布/).waitFor();
  assert.ok(await button(page, "发布策略").isDisabled());
  const lost = Number(await page.locator("[data-loss]").innerText());
  assert.ok(lost > 0);
  await capture(page, "regression-blocked");
  await button(page, "返回编辑").click();
  await button(page, "放弃更改").click();
  assert.ok(await page.getByRole("radio", { name: "所有已注册用户" }).isChecked());
}
