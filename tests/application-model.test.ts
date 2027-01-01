import assert from "node:assert/strict";
import { test } from "node:test";
import {
  applicationReads,
  applicationScope,
  clientTab,
  deliveryStatus,
  directoryFilter,
  directoryResults,
} from "../src/components/console/application-model";
import {
  clientChanges,
  clientDefaults,
  environmentOptions,
  newEnvironment,
  registrationIssue,
  registrationOptions,
} from "../src/components/console/client-form";
import type { AppConfig, Client } from "../src/components/console/model";
import { type Application, baseline, emptyBook } from "../src/lib/policy";

const origin = "https://blog.example.test";
const callback = `${origin}/auth/callback`;
const app: Application = {
  id: "client-test",
  name: "Blog",
  group: null,
  managed: false,
  enabled: false,
  private: false,
  redirects: [callback],
};
const client: Client = {
  ...app,
  application: "articles",
  environment: "staging",
  managed: true,
  configured: true,
  canEnable: true,
  purpose: "reader",
  version: 3,
  operationId: null,
  listed: false,
  requiresMfa: false,
  lastRotationAt: null,
  lastDeliveryAt: null,
  requiresReadback: false,
  delivery: "ready",
  scopes: ["openid"],
  redirectUris: app.redirects,
};
const limits = {
  environment: "production",
  policy: { purpose: "reader" as const, listed: true, group: null, private: true },
};
const preset: AppConfig = {
  ...limits.policy,
  name: "Blog",
  application: "reserved",
  scopes: ["openid", "profile"],
  callbacks: [callback, "https://preset.example.test/auth/callback"],
};

test("directory, delivery catalog and details request only the records their views consume", () => {
  const directory = applicationReads(undefined, "overview", false);
  assert.deepEqual(directory, {
    clients: "admin/clients",
    client: null,
    policies: "admin/policies",
    groups: null,
  });
  assert.deepEqual(applicationReads(undefined, "overview", true), {
    ...directory,
    policies: null,
    groups: "admin/groups",
  });
  assert.deepEqual(applicationReads(app.id, "config", false), directory);
  const summary = applicationReads(app.id, "overview", false);
  assert.deepEqual(summary, { ...directory, clients: null, client: `admin/clients/${app.id}` });
  assert.deepEqual(applicationReads(app.id, "logs", false), { ...summary, policies: null });
  for (const tab of ["access", "security", "members"] as const) {
    assert.deepEqual(applicationReads(app.id, tab, false), { ...directory, clients: null });
  }
  assert.equal(clientTab("constructor"), "overview");
  assert.equal(directoryFilter("__proto__"), "all");
});

test("search counts reflect the keyword and pending delivery is independent of enabled state", () => {
  const apps = [app, { ...app, id: "client-live", enabled: true }];
  const clients = [
    client,
    {
      ...client,
      id: "client-live",
      environment: "production",
      delivery: "pending" as const,
      enabled: true,
    },
  ];
  const pending = directoryResults(apps, clients, "  ArTiCles  ", "pending");
  assert.deepEqual(pending.counts, { all: 2, enabled: 1, disabled: 1, pending: 1 });
  assert.equal(pending.rows[0]?.app.id, "client-live");
  assert.equal(directoryResults(apps, clients, "STAGING", "enabled").rows.length, 0);
  assert.equal(directoryResults(apps, clients, "", "enabled").rows[0]?.app.id, "client-live");
  assert.equal(directoryResults(apps, clients, "test", "all").rows[0]?.app.id, app.id);
  assert.equal(directoryResults(apps, clients, "Blog", "disabled").rows[0]?.app.id, app.id);
  assert.equal(
    directoryResults(apps, [{ ...client, requiresReadback: true }], "", "pending").rows[0]?.app.id,
    app.id,
  );
});

test("directory reports effective access and real embedding capability", () => {
  const book = emptyBook();
  assert.match(applicationScope(book, app, []).scope, /默认拒绝/);
  assert.equal(applicationScope(book, app, []).method, "OIDC");
  const strict = { ...app, managed: true, private: true, group: "editors" };
  book.apps.push({ ...baseline(strict), registeredGroup: true, origins: [origin] });
  assert.deepEqual(applicationScope(book, strict, [{ key: "editors", name: "编辑组" }]), {
    scope: "编辑组 · 私网",
    minutes: 30,
    method: "同页登录",
  });
});

test("environments group by application without merging clients with the same label", () => {
  const second = {
    ...client,
    id: "other",
    redirectUris: ["https://other.example.test/auth/callback"],
  };
  const unrelated = { ...client, id: "other-app", application: "reviews" };
  const apps = { items: [client, second, unrelated], catalog: [] };
  const options = environmentOptions(client, apps);
  assert.deepEqual(options.others, [second]);
  assert.equal(options.blocked, undefined);
  assert.match(
    environmentOptions(client, { ...apps, registrationLimits: limits }).blocked ?? "",
    /只能登记一次/,
  );
  assert.match(environmentOptions({ ...client, configured: false }, apps).blocked ?? "", /核对/);
  assert.deepEqual(
    environmentOptions(
      { ...client, application: null },
      { ...apps, items: [{ ...unrelated, application: null }] },
    ).others,
    [],
  );
});

test("preset environments use only unused manifest callbacks and cannot borrow a custom icon", () => {
  const managed = {
    ...client,
    application: preset.application,
    managed: false,
    iconPixels: "example",
  };
  const apps = { items: [managed], catalog: [preset] };
  const options = environmentOptions(managed, apps);
  assert.deepEqual(options.preset?.callbacks, [preset.callbacks[1]]);
  assert.equal(options.blocked, undefined);
  const seed = newEnvironment(managed, { name: true, icon: true }, options.preset);
  assert.deepEqual(seed, {
    ...clientDefaults(undefined, undefined, options.preset),
    environment: "",
    name: managed.name,
  });
  assert.equal(seed.iconPixels, undefined);
  const taken = { ...client, id: "taken", redirectUris: preset.callbacks.slice(1) };
  assert.match(
    environmentOptions(managed, { ...apps, items: [managed, taken] }).blocked ?? "",
    /回调/,
  );
});

test("a new environment takes only selected branding and never inherits grants, callbacks or login requirements", () => {
  const source = {
    ...client,
    iconPixels: "icon",
    purpose: "admin" as const,
    private: true,
    group: "editors",
    listed: true,
    enabled: true,
    scopes: ["openid", "groups"],
  };
  const draft = newEnvironment(source, { name: true, icon: true });
  assert.deepEqual(draft, {
    ...clientDefaults(undefined),
    application: "articles",
    name: "Blog",
    environment: "",
    iconPixels: "icon",
  });
  const unbranded = newEnvironment(source, { name: false, icon: false });
  assert.equal(unbranded.name, "");
  assert.equal(unbranded.iconPixels, undefined);
  const changes = clientChanges(
    { ...draft, uri: "https://dev.example.test/auth/callback", environment: "dev" },
    undefined,
  );
  assert.deepEqual(changes, {
    application: "articles",
    environment: "dev",
    name: "Blog",
    iconPixels: "icon",
    redirectUris: ["https://dev.example.test/auth/callback"],
    scopes: ["openid"],
    policy: { group: null, purpose: "reader", listed: false, private: false },
  });
});

test("ordinary registration allows the same application in another environment but not the same callback", () => {
  const options = registrationOptions([client], [], undefined);
  const draft = {
    ...clientDefaults(undefined),
    application: "articles",
    name: " Blog ",
    uri: callback,
  };
  assert.equal(registrationIssue(draft, options, undefined)?.field, "app-url");
  const uri = "https://production.example.test/auth/callback";
  const next = { ...draft, uri };
  assert.equal(registrationIssue(next, options, undefined), undefined);
  assert.deepEqual(clientChanges(next, undefined), {
    name: "Blog",
    application: "articles",
    environment: "production",
    redirectUris: [uri],
    scopes: ["openid"],
    policy: { purpose: "reader", private: false, listed: false, group: null },
  });
  assert.equal(
    registrationIssue({ ...next, uri: `${uri}?x=1` }, options, undefined)?.field,
    "app-url",
  );
  assert.equal(
    registrationIssue({ ...next, environment: "BAD" }, options, undefined)?.field,
    "app-environment",
  );
  assert.equal(registrationIssue({ ...next, name: "  " }, options, undefined)?.field, "app-name");
  assert.equal(
    registrationIssue({ ...next, application: "__proto__" }, options, undefined)?.field,
    "app-key",
  );
  const strict = {
    ...next,
    purpose: "admin" as const,
    group: "editors",
    private: true,
    scopes: ["openid", "groups"],
  };
  assert.deepEqual(clientChanges(strict, undefined).policy, {
    purpose: "admin",
    group: "editors",
    private: true,
    listed: false,
  });
});

test("restricted registration keeps fixed defaults, reserved callbacks and server-owned policy", () => {
  const options = registrationOptions([client], [preset], limits);
  const draft = {
    ...clientDefaults(limits),
    application: "articles",
    name: "Blog",
    uri: "https://custom.example.test/auth/callback",
  };
  assert.equal(draft.environment, limits.environment);
  assert.equal(draft.private, true);
  assert.equal(registrationIssue(draft, options, limits)?.field, "app-key");
  assert.equal(
    registrationIssue({ ...draft, application: preset.application }, options, limits)?.field,
    "app-key",
  );
  assert.equal(
    registrationIssue(
      { ...draft, application: "custom", uri: preset.callbacks[1] ?? "" },
      options,
      limits,
    )?.field,
    "app-url",
  );
  const free = { ...draft, application: "custom" };
  assert.equal(registrationIssue(free, options, limits), undefined);
  assert.equal("policy" in clientChanges(free, limits), false);
  assert.equal(
    clientChanges({ ...free, environment: "staging" }, limits).environment,
    limits.environment,
  );
  const reserved = options.presets[0];
  assert.ok(reserved);
  assert.deepEqual(reserved.callbacks, preset.callbacks.slice(1));
  const selected = clientDefaults(limits, undefined, reserved);
  assert.equal(registrationIssue(selected, options, limits, undefined, preset), undefined);
  assert.deepEqual(selected.scopes, preset.scopes);
  assert.equal("policy" in clientChanges(selected, undefined, undefined, preset), false);
  assert.equal(
    registrationOptions([{ ...client, application: preset.application }], [preset], limits).presets
      .length,
    0,
  );
});

test("editing reuses the current callback and sends only changed fields", () => {
  const draft = clientDefaults(undefined, client);
  const options = registrationOptions([client], [], undefined, client);
  assert.equal(registrationIssue(draft, options, undefined, client), undefined);
  assert.deepEqual(clientChanges(draft, undefined, client), {});
  assert.deepEqual(clientChanges({ ...draft, name: "New name" }, undefined, client), {
    name: "New name",
  });
  assert.deepEqual(clientChanges({ ...draft, private: true, name: "New name" }, limits, client), {
    name: "New name",
  });
});

test("directory names a simple allowed group without hiding additional conditions", () => {
  const groups = [{ key: "editors", name: "编辑组" }];
  const book = emptyBook();
  const rule = {
    id: "editors",
    name: "Editors",
    effect: "allow" as const,
    include: ["group:editors"],
    require: [],
    exclude: [],
  };
  book.rules.push(rule);
  book.apps.push({ ...baseline(app), order: [rule.id] });
  assert.equal(applicationScope(book, app, groups).scope, "编辑组");
  book.rules = [{ ...rule, exclude: ["user:blocked"] }];
  assert.equal(applicationScope(book, app, groups).scope, "1 条策略");
  book.rules = [{ ...rule, effect: "deny" }];
  assert.equal(applicationScope(book, app, groups).scope, "无人可访问");
});

test("delivery guidance distinguishes an abandoned preset from external management", () => {
  const preset = { ...client, managed: false, delivery: "external" as const, canEnable: false };
  assert.equal(deliveryStatus(preset).label, "外部管理");
  const abandoned = deliveryStatus({ ...preset, credentialIssue: "delivery_abandoned" });
  assert.equal(abandoned.label, "待重新申请");
  assert.equal(abandoned.rotate, true);
  assert.match(abandoned.issue ?? "", /轮换/);
});

test("a mismatched registration needs configuration review, not abandonment", () => {
  const pending = { ...client, configured: false, delivery: "pending" as const, canEnable: false };
  for (const item of [pending, { ...pending, credentialIssue: "registration_changed" as const }]) {
    const status = deliveryStatus(item);
    assert.match(status.issue ?? "", /登记/);
    assert.doesNotMatch(status.issue ?? "", /终止|轮换|审批已失效/);
  }
  assert.equal(
    deliveryStatus({ ...pending, credentialIssue: "approval_expired" }).label,
    "审批已过期",
  );
});
