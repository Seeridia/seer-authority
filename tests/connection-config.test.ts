import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { connections, validAuthorization, validateCallback } from "@/server/identity/providers";
import { providerSettings } from "@/server/identity/providers/config";
import { digest } from "@/server/provider/request";

const origin = "https://authority.example.test";
const secret = randomBytes(32).toString("base64url");
const campus = {
  id: "campus",
  adapter: "oidc",
  issuer: "https://campus.example.test",
  credentials: "CAMPUS",
};
const env = {
  NODE_ENV: "test",
  GOOGLE_CLIENT_ID: "google",
  GOOGLE_CLIENT_SECRET: secret,
  GITHUB_CLIENT_ID: "github",
  GITHUB_CLIENT_SECRET: secret,
  CAMPUS_CLIENT_ID: "campus",
  CAMPUS_CLIENT_SECRET: secret,
  OTHER_CLIENT_ID: "campus2",
  OTHER_CLIENT_SECRET: secret,
} as const;
function read(entries: unknown[], values: Record<string, string> = {}) {
  return providerSettings({ ...env, ...values, SEER_CONNECTIONS: JSON.stringify(entries) }, origin);
}

test("legacy GitHub and implicit Google credentials coexist with explicitly named adapters", async () => {
  const settings = read([
    campus,
    { id: "github", adapter: "github", credentials: "OTHER", label: "Code" },
  ]);
  const list = connections(settings);
  assert.deepEqual(
    list.map(({ id, label, status }) => [id, label, status]),
    [
      ["campus", "campus", "ready"],
      ["github", "Code", "ready"],
      ["google", "Google", "ready"],
    ],
  );
  assert.equal(settings.github, list[1]?.provider);
  const url = await settings.github?.authorize("state", "v".repeat(43));
  assert.equal(url?.searchParams.get("client_id"), env.OTHER_CLIENT_ID);
  const old = list[0];
  assert.ok(old);
  const rotated = read([campus], { CAMPUS_CLIENT_SECRET: "new-secret" }).connections[0];
  assert.equal(old.providerId, rotated?.providerId);
  assert.notEqual(old.revision, rotated?.revision);
  assert.ok(!JSON.stringify(settings).includes(secret));
});

test("duplicate IDs and issuer aliases fail closed, even in injected settings, without disabling unrelated providers", () => {
  for (const item of [
    { ...campus, id: "college", credentials: "OTHER" },
    { ...campus, issuer: "https://new.example.test", credentials: "OTHER" },
    { ...campus, id: "other", issuer: "https://new.example.test" },
  ]) {
    const list = read([campus, item]).connections;
    assert.deepEqual(
      list.filter((c) => c.status === "ready").map((c) => c.id),
      ["github", "google"],
    );
    assert.ok(list.some((c) => c.id === "campus" && c.status === "invalid" && !c.provider));
    assert.equal(new Set(list.map((c) => c.id)).size, list.length);
  }
  const [entry] = read([campus]).connections;
  assert.ok(entry);
  const duplicate = connections({ connections: [entry, { ...entry, id: "campus-2" }] });
  assert.ok(duplicate.every((c) => c.status === "invalid" && !c.provider));
});

test("one malformed item, reserved name or invalid issuer cannot take down other connections", () => {
  const badIds = [
    "qq",
    "password",
    "passkey",
    "credential",
    "email",
    "connections",
    "factor",
    "-id",
    "a_b",
    "A",
    "a".repeat(33),
  ];
  const settings = read([
    null,
    {},
    ...badIds.map((id) => ({ ...campus, id })),
    { ...campus, id: "broken", credentials: "../bad" },
    { ...campus, id: "bad-issuer", issuer: "http://other.example.test", credentials: "OTHER" },
    { ...campus, id: "bad-inline", credentials: "INLINE", client_secret: secret },
    campus,
  ]);
  assert.deepEqual(
    settings.connections.filter((c) => c.status === "ready").map((c) => c.id),
    ["campus", "github", "google"],
  );
  assert.ok(!settings.connections.some((c) => badIds.includes(c.id) && c.provider));
  assert.ok(settings.connections.find((c) => c.id === "bad-issuer" && c.status === "invalid"));
  assert.ok(!JSON.stringify(settings).includes(secret));
  for (const issuer of [
    "",
    "https://login",
    "https://127.1",
    "https://[::1]",
    "https://x.localhost",
    "https://x.local",
    "https://user@id.example.test",
    "https://id.example.test:9000",
    "https://id.example.test?x",
    "https://id.example.test/#x",
    "https://accounts.google.com",
  ]) {
    const [entry] = read([{ ...campus, issuer }]).connections;
    assert.equal(entry?.status, "invalid", issuer);
    assert.equal(entry.provider, undefined);
  }
  const [missing] = read([campus], { CAMPUS_CLIENT_SECRET: " " }).connections;
  assert.equal(missing?.status, "incomplete");
  assert.equal(missing.provider, undefined);
  assert.throws(() => providerSettings({ ...env, SEER_CONNECTIONS: secret }, origin), {
    message: "Invalid SEER_CONNECTIONS configuration",
  });
  assert.throws(() => providerSettings(env, "http://authority.example.test"));
});

test("QQ remains reserved and its namespace is scoped to the application ID", () => {
  const [qq] = read([{ id: "qq", adapter: "qq", credentials: "QQ" }], {
    QQ_CLIENT_ID: "101",
    QQ_CLIENT_SECRET: secret,
  }).connections;
  assert.ok(qq);
  assert.equal(qq.status, "reserved");
  assert.equal(qq.providerId, `qq:${digest("101")}`);
  assert.equal(qq.provider, undefined);
  assert.equal(
    validateCallback(qq, new URLSearchParams({ state: "s".repeat(43), code: "ok" })),
    undefined,
  );
  assert.equal(
    validAuthorization(qq, new URL("https://accounts.google.com/o/oauth2/v2/auth")),
    false,
  );
});

test("provider verification can check Google offline, without resolving SMTP references or printing secrets", () => {
  const verify = (scope: string, settings: Record<string, string>) =>
    spawnSync(process.execPath, ["--import", "tsx", "scripts/providers.ts", "verify", scope], {
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH,
        BETTER_AUTH_URL: origin,
        SEER_PROVIDER_REFS: "/absent",
        ...settings,
      },
      encoding: "utf8",
    });
  const ok = verify("google", env);
  assert.equal(ok.status, 0);
  assert.match(ok.stdout, /PASS google OIDC/);
  const invalid = verify("connections", {
    SEER_CONNECTIONS: JSON.stringify([campus]),
    CAMPUS_CLIENT_SECRET: secret,
  });
  assert.equal(invalid.status, 1);
  assert.ok(![ok.stdout, ok.stderr, invalid.stdout, invalid.stderr].join("").includes(secret));
});
