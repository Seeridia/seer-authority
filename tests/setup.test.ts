import assert from "node:assert/strict";
import { test } from "node:test";
import type { Client } from "../src/components/console/model";
import { hasAccessPath } from "../src/components/console/policy-draft";
import {
  canToggle,
  compatible,
  copySetupChoices,
  readSetup,
  rememberSetup,
  resumeSetup,
  sdkExample,
  settingsPath,
  setupChecks,
  setupGuide,
  setupPath,
  stepPath,
} from "../src/components/console/setup-model";
import { type Application, type Book, baseline, type Rule } from "../src/lib/policy";
import { currentSdkVersion } from "../src/lib/sdk-version";

const site = "https://blog.example.com";
const frame = "https://login.example.com";
const issuer = "https://id.example.com/api/auth";
const app: Application = {
  id: "blog",
  name: "Blog",
  managed: false,
  enabled: true,
  private: false,
  group: null,
  redirects: [`${site}/auth/callback`],
};
const client: Client = {
  ...app,
  application: "blog",
  environment: "test",
  managed: true,
  configured: true,
  canEnable: true,
  purpose: "reader",
  version: 1,
  operationId: null,
  listed: true,
  requiresMfa: false,
  lastRotationAt: null,
  lastDeliveryAt: null,
  requiresReadback: false,
  delivery: "ready",
  scopes: ["openid"],
  redirectUris: app.redirects,
};
const allow: Rule = {
  id: "allow",
  name: "Allow",
  effect: "allow",
  include: ["everyone"],
  require: [],
  exclude: [],
};
const deny: Rule = { ...allow, id: "deny", name: "Deny", effect: "deny" };
function policy(...rules: Rule[]): Book {
  return {
    rules,
    sets: [{ id: "all", name: "All", members: ["everyone"] }],
    apps: [{ ...baseline(app), origins: [site], order: rules.map((rule) => rule.id) }],
  };
}
const choices = (query = "") => readSetup(new URLSearchParams(query));

test("copying an SDK login method keeps the target step and any unselected preferences", () => {
  const source = choices(
    "step=check&front=vue&back=fastapi&version=0.3.0&theme=dark&layout=full&locale=en",
  );
  const target = choices("step=access&mode=oidc&front=react&back=next");
  for (const mode of ["embedded", "redirect"] as const) {
    const from = { ...source, mode, other: "ignored" };
    assert.deepEqual(copySetupChoices(from, target, { framework: false, appearance: false }), {
      ...target,
      mode,
    });
    assert.deepEqual(copySetupChoices(from, target, { framework: true, appearance: false }), {
      ...target,
      mode,
      front: "vue",
      back: "fastapi",
      version: "0.3.0",
    });
    assert.deepEqual(copySetupChoices(from, target, { framework: false, appearance: true }), {
      ...target,
      mode,
      layout: "full",
      theme: "dark",
      locale: "en",
    });
    assert.deepEqual(copySetupChoices(from, target, { framework: true, appearance: true }), {
      ...source,
      mode,
      step: "access",
    });
  }
  assert.equal(target.mode, "oidc");
});

test("copying OIDC or gateway login leaves all target SDK preferences intact", () => {
  const target = choices("step=access&mode=embedded&front=vue&back=fastapi&theme=dark&locale=en");
  for (const mode of ["oidc", "gateway"] as const) {
    const source = choices(`step=check&mode=${mode}&version=0.3.0&layout=full`);
    assert.deepEqual(copySetupChoices(source, target, { framework: true, appearance: true }), {
      ...target,
      mode,
    });
  }
});

test("only registered wizard preferences survive navigation", () => {
  const defaults = choices();
  assert.deepEqual(
    choices(
      "step=logs&mode=bad&front=constructor&back=__proto__&theme=cyan&layout=x&locale=fr&version=next",
    ),
    defaults,
  );
  assert.equal(readSetup(new URLSearchParams(), true).mode, "embedded");
  const selected = choices(
    "step=connect&mode=embedded&front=vue&back=fastapi&theme=dark&layout=full&locale=en&version=0.3.0",
  );
  const extra = { ...selected, app: "other", tab: "logs", token: "ignored" };
  for (const path of [setupPath(app.id, extra), settingsPath(app.id, "config", extra)]) {
    const url = new URL(path, site);
    assert.deepEqual(readSetup(url.searchParams), selected);
    assert.doesNotMatch(path, /other|logs|token/);
  }
  assert.equal(compatible("react", "nuxt"), false);
  assert.equal(choices("front=vue&back=next").back, "express");
});

test("an ordered deny can block both later allows and the ordinary fallback", () => {
  const blocked = policy(deny, allow);
  assert.ok(blocked.apps[0]);
  blocked.apps[0].fallback = true;
  assert.equal(hasAccessPath(blocked, app), false);
  assert.equal(hasAccessPath(policy(allow, deny), app), true);
  assert.equal(hasAccessPath(policy({ ...deny, require: ["group:editors"] }, allow), app), true);
  assert.equal(hasAccessPath(policy({ ...deny, exclude: ["user:sam"] }, allow), app), true);
  for (const all of ["everyone", "set:all"]) {
    assert.equal(hasAccessPath(policy({ ...allow, exclude: [all] }), app), false);
    assert.equal(hasAccessPath(policy({ ...deny, include: [all] }, allow), app), false);
  }
});

test("an allow must reach an exception to each earlier blanket deny", () => {
  const exceptA = { ...deny, exclude: ["user:a"] };
  const onlyB = { ...allow, include: ["user:b"] };
  assert.equal(hasAccessPath(policy(exceptA, onlyB), app), false);
  assert.equal(hasAccessPath(policy(onlyB, exceptA), app), true);
  assert.equal(hasAccessPath(policy(exceptA, { ...allow, include: ["group:staff"] }), app), true);
  const strict = { ...app, managed: true, group: "staff" };
  const forStaff = { ...exceptA, include: ["group:staff"] };
  assert.equal(hasAccessPath(policy(forStaff, onlyB), strict), false);
  assert.equal(hasAccessPath(policy(forStaff, onlyB), app), true);
});

test("ordinary fallback needs a possible exception after all denies", () => {
  const exceptA = { ...deny, exclude: ["user:a"] };
  const fallback = (last: Rule) => {
    const book = policy(exceptA, { ...last, id: "last" });
    assert.ok(book.apps[0]);
    book.apps[0].fallback = true;
    return book;
  };
  assert.equal(hasAccessPath(fallback({ ...deny, exclude: ["user:b"] }), app), false);
  assert.equal(hasAccessPath(fallback({ ...deny, include: ["user:a"] }), app), false);
  const possible = fallback({ ...deny, exclude: ["group:staff"] });
  assert.equal(hasAccessPath(possible, app), true);
  assert.equal(hasAccessPath(possible, { ...app, managed: true, group: "staff" }), false);
});

test("unbound apps default to deny and strict apps need their registered group", () => {
  const book = policy();
  assert.equal(hasAccessPath({ ...book, apps: [] }, app), false);
  assert.ok(book.apps[0]);
  book.apps[0].fallback = true;
  assert.equal(hasAccessPath(book, app), true);
  const strict = { ...app, managed: true, group: "editors" };
  assert.equal(hasAccessPath(book, strict), false);
  book.apps[0].registeredGroup = true;
  assert.equal(hasAccessPath(book, strict), true);
  assert.equal(hasAccessPath(policy(allow), { ...strict, group: null }), false);
});

test("embedded login requires one exact, allowed callback on a separate host", () => {
  function check(redirects: string[], origin?: string) {
    return setupChecks(
      policy(allow),
      { ...app, redirects },
      { ...client, redirectUris: redirects },
      "embedded",
      origin,
    );
  }
  const multi = [`${frame}/legacy`, "https://other.example.com/auth/callback", ...app.redirects];
  assert.deepEqual(check(multi, frame), {
    config: undefined,
    embed: undefined,
    access: undefined,
    credential: undefined,
  });
  const embedded = choices("mode=embedded");
  const many = { ...app, redirects: multi };
  assert.equal(sdkExample(embedded, many, issuer, frame, [site])?.origin, site);
  assert.equal(sdkExample(embedded, many, issuer, frame)?.origin, undefined);
  assert.ok(check(app.redirects).embed);
  assert.ok(check(app.redirects, `${site}:8443`).embed);
  assert.ok(check(["https://other.example.com/auth/callback"], frame).embed);
  assert.ok(check([`${site}/legacy`], frame).config);
  assert.ok(check(["invalid"], frame).config);
  const redirects = [`${site}/legacy`];
  assert.equal(
    setupChecks(policy(), { ...app, redirects }, { ...client, redirectUris: redirects }, "oidc")
      .config,
    undefined,
  );
});

test("disabled state and handoff status do not mask independent configuration issues", () => {
  const off = { ...app, enabled: false, unavailable: "应用接入配置无效" };
  const disabled = { ...client, enabled: false };
  const check = (changes: Partial<Client>) =>
    setupChecks(policy(allow), off, { ...disabled, ...changes }, "redirect");
  assert.equal(check({}).config, undefined);
  assert.ok(check({ canEnable: false }).config);
  assert.ok(check({ configured: false, delivery: "pending" }).config);
  assert.ok(check({ redirectUris: [] }).config);
  const pending = check({ delivery: "pending", canEnable: false });
  assert.equal(pending.config, undefined);
  assert.match(pending.credential ?? "", /尚未交付/);
  assert.match(check({ requiresReadback: true }).credential ?? "", /核实/);
  const rotating = { ...client, delivery: "pending" as const, canEnable: false };
  const active = setupChecks(policy(allow), app, rotating, "redirect");
  assert.equal(active.config, undefined);
  assert.match(active.credential ?? "", /当前凭据/);
  const problem = "应用的服务凭据已过期或不可用";
  assert.equal(
    setupChecks(policy(), { ...app, unavailable: problem }, rotating, "redirect").config,
    problem,
  );
});

test("guides point to the exact pair or a protocol reference, never a substitute stack", () => {
  const vue = choices("front=vue&back=fastapi&mode=embedded");
  const guide = new URL(setupGuide(vue).href);
  assert.equal(guide.searchParams.get("version"), currentSdkVersion);
  assert.equal(guide.searchParams.get("mode"), "embedded");
  assert.equal(guide.searchParams.get("pair"), "vue-fastapi");
  for (const query of ["front=svelte&back=express", "front=react&back=hono"]) {
    assert.equal(new URL(setupGuide(choices(query)).href).pathname, "/reference/");
    assert.equal(sdkExample(choices(query), app, issuer), undefined);
  }
});

test("OIDC and gateway use discovery without SDK commands or framework choices in links", () => {
  for (const mode of ["oidc", "gateway"]) {
    const selected = choices(`front=vue&back=fastapi&mode=${mode}`);
    assert.equal(sdkExample(selected, app, issuer), undefined);
    assert.equal(setupGuide(selected, true).href, "https://authority-docs.seeridia.top/oidc/");
  }
});

test("Vue + FastAPI keeps the embedded origin but never offers login alone for strict access", () => {
  const vue = choices("front=vue&back=fastapi&mode=embedded&theme=dark&locale=en");
  const ordinary = sdkExample(vue, app, issuer, frame);
  assert.match(ordinary?.component ?? "", /mode="embedded" locale="en".*theme="dark"/);
  assert.match(ordinary?.server ?? "", /await auth.require_session/);
  const strict = sdkExample(vue, { ...app, managed: true }, issuer, frame);
  assert.ok(strict);
  assert.equal(strict.server, undefined);
  assert.equal(strict.component, undefined);
  assert.ok(strict.environment.includes(`SEER_FRAME_ORIGIN=${frame}\n`));
  assert.doesNotMatch(strict.environment, /SEER_SERVICE_KEY|DATABASE_URL/);
  assert.doesNotMatch(strict.install, /authority-(server|admission|react)/);
  assert.match(setupGuide(vue, true).label, /仅基础登录/);
  const legacy = sdkExample({ ...vue, version: "0.3.0" }, app, issuer);
  assert.match(legacy?.environment ?? "", /^SEER_FRAME_ORIGIN=$/m);
  assert.doesNotMatch(legacy?.component ?? "", /theme=|layout=/);
});

test("Vue + FastAPI guides keep the console sign-in mode in both languages and SDK versions", async () => {
  const docs = await import(new URL("../apps/docs/lib/examples.ts", import.meta.url).href);
  const reading = await import(new URL("../apps/docs/lib/reading.ts", import.meta.url).href);
  for (const version of [currentSdkVersion, "0.3.0"]) {
    for (const mode of ["redirect", "embedded"]) {
      const selected = choices(`front=vue&back=fastapi&version=${version}&mode=${mode}`);
      const sample = sdkExample(selected, app, issuer, frame, [site]);
      const expected = `mode="${mode}"`;
      assert.ok(sample?.component?.includes(expected));
      const guide = new URL(setupGuide(selected).href);
      const filters = reading.readFilters(guide.searchParams, null, "quickstarts");
      const pair = reading.selectedPair(filters);
      assert.equal(filters.mode, mode);
      assert.equal(reading.pairId(pair), "vue-fastapi");
      assert.equal(reading.guideParams(filters, version).get("mode"), mode);
      for (const lang of ["zh", "en"]) {
        const [, code] = docs.frontend(pair.front, lang, pair.back, version, filters.mode);
        assert.ok(code.includes(expected));
      }
    }
  }
});

test("standalone guides default to popup and only suppress unsupported embedded mode", async () => {
  const docs = await import(new URL("../apps/docs/lib/examples.ts", import.meta.url).href);
  const reading = await import(new URL("../apps/docs/lib/reading.ts", import.meta.url).href);
  for (const [version, query, mode] of [
    [currentSdkVersion, "", "popup"],
    [currentSdkVersion, "mode=unknown", "popup"],
    ["0.1.4", "mode=embedded", "popup"],
    ["0.1.4", "mode=redirect", "redirect"],
  ]) {
    const filters = reading.readFilters(new URLSearchParams(query), null, "quickstarts");
    const [, code] = docs.frontend("vue", "en", "fastapi", version, filters.mode);
    assert.ok(code.includes(`mode="${mode}"`));
    const href = reading.readingHref(
      `/en/quickstarts/?version=${version}#button`,
      filters,
      currentSdkVersion,
    );
    const link = new URL(href, site);
    assert.equal(link.searchParams.get("mode"), mode === "redirect" ? mode : null);
    assert.equal(link.hash, "#button");
  }
});

test("guide pairs, installs and protected handlers match the docs for both versions", async () => {
  // The docs have a separate tsconfig and are not shipped with the console.
  const docs = await import(new URL("../apps/docs/lib/examples.ts", import.meta.url).href);
  for (const pair of docs.matrix) {
    if (pair.back === "node" || pair.status === "protocol") continue;
    for (const version of [currentSdkVersion, "0.3.0"]) {
      for (const managed of [false, true]) {
        const selected = choices(`front=${pair.front}&back=${pair.back}&version=${version}`);
        const sample = sdkExample(selected, { ...app, managed }, issuer);
        assert.ok(sample);
        const guide = new URL(setupGuide(selected, managed).href);
        const enhanced = managed && pair.back !== "fastapi";
        assert.equal(guide.searchParams.get("pair"), `${pair.front}-${pair.back}`);
        assert.equal(guide.searchParams.get("access"), enhanced ? "enhanced" : null);
        assert.equal(guide.searchParams.get("version"), version);
        assert.equal(sample.install, docs.install(pair, "npm", enhanced, version));
        assert.equal(sample.pip, pair.back === "fastapi" ? docs.pythonInstall(version) : undefined);
        assert.match(sample.environment, /^SEER_CLIENT_SECRET=$/m);
        assert.doesNotMatch(sample.environment, /SEER_FRAME_ORIGIN/);
        if (enhanced) {
          assert.match(sample.environment, /^SEER_SERVICE_KEY=$/m);
          for (const key of ["SERVICE_ORIGIN", "CERT_FILE", "KEY_FILE", "CA_FILE"])
            assert.ok(sample.environment.includes(`SEER_${key}=`));
        }
        if (["next", "nuxt"].includes(pair.back) || (managed && pair.back === "fastapi")) {
          assert.equal(sample.server, undefined);
          continue;
        }
        const source = docs.backend(pair.back, enhanced)[0][1];
        assert.equal(
          sample.server,
          source.replace(", scopes: ['profile']", "").replace('    scopes=["profile"],\n', ""),
        );
        assert.match(sample.component ?? "", /redirect/);
      }
    }
  }
});

test("preview to installation and settings keeps the selected SDK release and stack", () => {
  for (const version of ["0.3.0", currentSdkVersion]) {
    const preview = choices(
      `step=method&preview=1&front=vue&back=fastapi&version=${version}&mode=embedded&locale=en&layout=borderless&theme=dark`,
    );
    const url = new URL(stepPath(app.id, preview, "connect"), site);
    assert.equal(url.searchParams.has("preview"), false);
    assert.equal(url.searchParams.get("app"), app.id);
    const selected = readSetup(url.searchParams);
    assert.deepEqual(selected, { ...preview, step: "connect" });
    for (const tab of ["config", "access", "security", "logs"]) {
      const detail = new URL(settingsPath(app.id, tab, selected), site);
      assert.equal(detail.searchParams.get("from"), "setup");
      assert.equal(detail.searchParams.get("tab"), tab);
      assert.deepEqual(readSetup(detail.searchParams), selected);
    }
    const sample = sdkExample(selected, app, issuer, frame, [site]);
    assert.ok(sample?.component);
    assert.ok(sample.install.includes(`@seeridia/authority-vue@${version}`));
    assert.ok(sample.pip?.includes(`seer-authority[fastapi]==${version}`));
    assert.match(sample.component, /mode="embedded" locale="en"/);
    if (version === currentSdkVersion)
      assert.match(sample.component, /layout="borderless" theme="dark"/);
    else assert.doesNotMatch(sample.component, /layout=|theme=/);
    const guide = new URL(setupGuide(selected).href);
    assert.equal(guide.searchParams.get("pair"), "vue-fastapi");
    assert.equal(guide.searchParams.get("version"), version);
  }
});

test("resume saves only wizard preferences per tab, administrator, session and client", () => {
  const owner = { userId: "admin", expiresAt: "2027-01-01T13:00:00Z" };
  const saved = choices("step=access&version=0.3.0&front=vue&back=fastapi&mode=embedded");
  const entries = new Map<string, string>();
  const original = Object.getOwnPropertyDescriptor(globalThis, "sessionStorage");
  try {
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        setItem: (key: string, value: string) => entries.set(key, value),
        getItem: (key: string) => entries.get(key) ?? null,
      },
    });
    const extra = { ...saved, token: "unused", other: "unused" };
    assert.equal(rememberSetup(owner, app.id, extra), true);
    assert.deepEqual([...entries.values()], [new URLSearchParams(saved).toString()]);
    assert.deepEqual(resumeSetup(owner, app.id), saved);
    assert.equal(resumeSetup(owner, "blog-test"), undefined);
    assert.equal(resumeSetup({ ...owner, userId: "other" }, app.id), undefined);
    assert.equal(resumeSetup({ ...owner, expiresAt: "2027-01-01T14:00:00Z" }, app.id), undefined);
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      value: {
        setItem() {
          throw new Error("Quota exceeded");
        },
        getItem: (key: string) => entries.get(key) ?? null,
      },
    });
    assert.equal(rememberSetup(owner, app.id, choices("step=check")), false);
    assert.deepEqual(resumeSetup(owner, app.id), saved);
    Object.defineProperty(globalThis, "sessionStorage", {
      configurable: true,
      get() {
        throw new Error("Unavailable");
      },
    });
    assert.equal(rememberSetup(owner, app.id, saved), false);
    assert.equal(resumeSetup(owner, app.id), undefined);
  } finally {
    if (original) Object.defineProperty(globalThis, "sessionStorage", original);
    else Reflect.deleteProperty(globalThis, "sessionStorage");
  }
});

test("activation needs delivery, a valid callback, the selected embedding and an access path", () => {
  const off = { ...app, enabled: false };
  const disabled = { ...client, enabled: false };
  const blocked = setupChecks({ ...policy(), apps: [] }, off, disabled, "embedded", frame);
  assert.match(blocked.access ?? "", /拒绝所有/);
  assert.equal(canToggle(disabled, blocked), false);
  const allowed = policy(allow);
  const valid = setupChecks(allowed, off, disabled, "embedded", frame);
  assert.equal(canToggle(disabled, valid), true);
  assert.equal(canToggle({ ...disabled, canEnable: false }, valid), false);
  for (const changes of [
    { delivery: "pending" as const },
    { requiresReadback: true },
    { redirectUris: [] },
    { configured: false },
  ]) {
    const next = { ...disabled, ...changes };
    assert.equal(canToggle(next, setupChecks(allowed, off, next, "embedded", frame)), false);
  }
  assert.equal(canToggle(disabled, setupChecks(allowed, off, disabled, "embedded")), false);
  assert.equal(canToggle(disabled, setupChecks(allowed, off, disabled, "oidc")), true);
  assert.equal(canToggle({ ...client, canEnable: false, delivery: "pending" }, blocked), true);
});

test("OIDC handoff keeps both ordinary and strict clients disabled until publication", () => {
  for (const managed of [false, true]) {
    const group = managed ? "editors" : null;
    const off = { ...app, managed, group, enabled: false };
    const delivered: Client = {
      ...client,
      enabled: false,
      group,
      purpose: managed ? "admin" : "reader",
    };
    const initial = policy();
    const binding = initial.apps[0];
    assert.ok(binding);
    binding.origins = [];
    const issues = setupChecks(initial, off, delivered, "oidc");
    assert.deepEqual(
      [issues.embed, issues.config, issues.credential],
      [undefined, undefined, undefined],
    );
    assert.match(issues.access ?? "", /拒绝所有/);
    assert.equal(canToggle(delivered, issues), false);
    if (managed) {
      const rule = { ...allow, include: ["group:editors"] };
      initial.rules.push(rule);
      binding.order = [rule.id];
    } else binding.fallback = true;
    assert.equal(canToggle(delivered, setupChecks(initial, off, delivered, "oidc")), true);
  }
});

test("credential failures point to delivery or rotation without blaming valid callbacks", () => {
  for (const enabled of [false, true]) {
    const strict = {
      ...app,
      managed: true,
      group: "editors",
      enabled,
      unavailable: "服务凭据不可用",
    };
    const expired: Client = {
      ...client,
      enabled,
      purpose: "admin",
      group: "editors",
      canEnable: false,
      credentialIssue: "service_unavailable",
    };
    const issues = setupChecks(policy(allow), strict, expired, "oidc");
    assert.equal(issues.config, undefined);
    assert.match(issues.credential ?? "", /轮换/);
    assert.equal(canToggle(expired, issues), enabled);
    const invalid = setupChecks(policy(allow), strict, { ...expired, redirectUris: [] }, "oidc");
    assert.match(invalid.config ?? "", /登记信息不一致/);
  }
  for (const credentialIssue of ["approval_expired", "approval_changed"] as const) {
    const pending: Client = {
      ...client,
      enabled: false,
      delivery: "pending",
      requiresReadback: true,
      credentialIssue,
    };
    const issues = setupChecks(policy(allow), { ...app, enabled: false }, pending, "oidc");
    assert.equal(issues.config, undefined);
    assert.match(issues.credential ?? "", /审批/);
    assert.doesNotMatch(issues.credential ?? "", /原文件核对/);
    assert.equal(canToggle(pending, issues), false);
  }
});

test("an abandoned preset requires rotation even with valid callbacks and publication", () => {
  const stopped: Client = {
    ...client,
    managed: false,
    enabled: false,
    canEnable: false,
    delivery: "external",
    credentialIssue: "delivery_abandoned",
  };
  const issues = setupChecks(policy(allow), { ...app, enabled: false }, stopped, "oidc");
  assert.equal(issues.config, undefined);
  assert.match(issues.credential ?? "", /轮换/);
  assert.equal(canToggle(stopped, issues), false);
});
