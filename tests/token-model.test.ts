import assert from "node:assert/strict";
import { test } from "node:test";
import { distinctLabel } from "../src/components/console/model";
import {
  agentPrompt,
  audience,
  createPath,
  localMcpJSON,
  mcpJSON,
  mcpPath,
  returnPath,
  reviewEdit,
  startSetup,
} from "../src/components/console/token-model";
import {
  applicable,
  presets,
  type TokenConfig,
  type TokenView,
  tokenPattern,
} from "../src/lib/management";
import { currentSdkVersion } from "../src/lib/sdk-version";

const secret = `seer_pat_${"x".repeat(43)}`;
const origin = "https://id.example.org";
const config: TokenConfig = {
  name: "Blog 部署",
  apps: ["blog"],
  mode: "confirm",
  scopes: applicable(presets.apps, ["blog"]),
  networks: [],
};
const token: TokenView = {
  ...config,
  id: "blog-test",
  suffix: "xxxx",
  version: 2,
  createdAt: "2026-12-01T00:00:00Z",
  expiresAt: "2027-03-01T00:00:00Z",
  previousUntil: null,
  lastUsedAt: null,
  pending: 1,
  status: "active",
};

test("token choices and summaries distinguish same-name clients even when only one is selected", () => {
  const staging = { id: "blog-staging", name: "Blog" };
  const production = { id: "seer_ab1234567890cdef0", name: "Blog" };
  const docs = { id: "docs", name: "Docs" };
  const apps = [staging, production, docs];
  assert.deepEqual(
    apps.map((app) => distinctLabel(app, apps)),
    ["Blog · blog-staging", "Blog · seer_ab…cdef0", "Docs"],
  );
  assert.equal(audience({ apps: [staging.id] }, apps), "Blog · blog-staging");
  assert.equal(audience({ apps: [production.id] }, apps), "Blog · seer_ab…cdef0");
  const scoped = { ...token, apps: [production.id, staging.id] };
  const summary = audience(scoped, apps);
  assert.equal(summary, "Blog · seer_ab…cdef0、Blog · blog-staging");
  assert.equal(
    startSetup({ token: scoped, apps: summary, rotated: false }, "manual").summary?.access,
    `应用管理 · ${summary}`,
  );
});

test("same-name clients with identical shortened IDs keep their full IDs", () => {
  const apps = [
    { id: "seer_ab1111111111cdef0", name: "Blog" },
    { id: "seer_ab2222222222cdef0", name: "Blog" },
  ];
  for (const app of apps) {
    assert.equal(distinctLabel(app, apps), `Blog · ${app.id}`);
    assert.equal(audience({ apps: [app.id] }, apps), `Blog · ${app.id}`);
  }
});

test("token summaries preserve unique, unrestricted, empty and removed application scopes", () => {
  const apps = [{ id: "blog", name: "Blog" }];
  assert.equal(audience(token, apps), "Blog");
  assert.equal(audience({ apps: null }, apps), "所有应用（含新增应用）");
  assert.equal(audience({ apps: [] }, apps), "");
  assert.equal(audience({ apps: ["removed"] }, apps), "已移除的应用");
});

test("cancel returns to the originating create link and drops unrelated parameters", () => {
  for (const tab of ["manual", "agent"] as const) {
    const entry = new URL(createPath(tab), origin);
    assert.equal(entry.pathname, "/admin/tokens/new");
    entry.searchParams.set("token", secret);
    assert.equal(returnPath(entry.search), `${mcpPath(tab)}#create-token`);
  }
  assert.equal(mcpPath("manual"), "/admin/mcp");
  assert.equal(mcpPath("agent"), "/admin/mcp?tab=agent");
  assert.equal(createPath(), "/admin/tokens/new");
  for (const search of ["", "?from=https://example.org", "?from=mcp-other", "?tab=agent"]) {
    assert.equal(returnPath(search), "/admin/tokens#create-token");
  }
});

test("leaving the create or rotate result keeps only the manual display summary", () => {
  assert.ok(tokenPattern.test(secret));
  for (const rotated of [true, false]) {
    const issued = { token, apps: "Blog", secret, rotated };
    assert.deepEqual(startSetup(issued, "manual"), {
      tab: "manual",
      summary: { name: "Blog 部署", access: "应用管理 · Blog" },
    });
    assert.deepEqual(startSetup(issued, "agent"), { tab: "agent" });
  }
});

test("MCP preview and Agent instructions show only a local placeholder or environment names", () => {
  const text = mcpJSON(`https://user:${secret}@id.example.org/${secret}?key=${secret}#${secret}`);
  const server = JSON.parse(text).mcpServers["seer-authority"];
  assert.deepEqual(server, {
    command: "npx",
    args: ["-y", `@seeridia/authority-mcp@${currentSdkVersion}`],
    env: { SEER_URL: origin, SEER_TOKEN: "<local-token>" },
  });
  assert.ok(!text.includes(secret));
  assert.ok(!agentPrompt.includes(origin) && !agentPrompt.includes("seer_pat_"));
  for (const field of [
    "SEER_URL",
    "SEER_TOKEN",
    "SEER_CLIENT_CERT_FILE",
    "SEER_CLIENT_KEY_FILE",
    "seer_get_identity",
    "seer_get_permissions",
    `@seeridia/authority-mcp@${currentSdkVersion}`,
  ])
    assert.ok(agentPrompt.includes(field));
});

test("only explicit manual copy includes a valid token, and clearing it prevents another copy", () => {
  const text = localMcpJSON(origin, secret);
  assert.ok(text && text === mcpJSON(origin).replace("<local-token>", secret));
  const { env } = JSON.parse(text).mcpServers["seer-authority"];
  assert.ok(env.SEER_TOKEN === secret && env.SEER_URL === origin);
  assert.equal(localMcpJSON(origin, ""), null);
  assert.equal(localMcpJSON(origin, "<local-token>"), null);
  assert.equal(localMcpJSON(origin, secret.slice(0, -1)), null);
  assert.ok(!mcpJSON(origin).includes(secret) && !agentPrompt.includes(secret));
});

test("renaming preserves pending requests while a change of scope or mode invalidates them", () => {
  assert.equal(
    reviewEdit({ ...config, scopes: config.scopes.toReversed() }, token, token).unchanged,
    true,
  );
  assert.deepEqual(reviewEdit({ ...config, name: "Blog" }, token, token), {
    changingAccess: false,
    stale: false,
    unchanged: false,
    notice: "",
  });
  for (const change of [
    { scopes: applicable(presets.read, config.apps) },
    { mode: "automatic" as const },
    { apps: null },
    { networks: ["192.0.2.0/24"] },
  ]) {
    const review = reviewEdit({ ...config, ...change }, token, { ...token, pending: 2 });
    assert.ok(review.changingAccess && !review.unchanged);
    assert.match(review.notice, /2 项待确认的请求将失效/);
  }
});

test("a changed version, missing record or paused token requires review before saving", () => {
  assert.equal(reviewEdit(config).stale, false);
  assert.equal(reviewEdit(config, token, { ...token, version: 3 }).stale, true);
  assert.equal(reviewEdit(config, token, { ...token, status: "paused" }).stale, true);
  assert.equal(reviewEdit(config, token).stale, true);
});
