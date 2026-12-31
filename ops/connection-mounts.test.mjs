import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import test from "node:test";

// Exercise the release entry point in a fresh process with synthetic, read-only
// files. Replace execve before importing it so the test never starts a server.
const launch = `
  import fs from "node:fs";
  import { syncBuiltinESMExports } from "node:module";
  import process from "node:process";
  const source = fs.readFileSync("ops/launch.mjs", "base64");
  const files = new Map(Object.entries({
    DATABASE_URL: "postgresql://seer_web@db/authority",
    BETTER_AUTH_SECRET: "a".repeat(32),
    SEER_PRIVATE_INGRESS_KEY: "b".repeat(32),
    SEER_SERVICE_INGRESS_KEY: "c".repeat(32),
    GITHUB_CLIENT_ID: "github",
    GITHUB_CLIENT_SECRET: "github-test",
    GOOGLE_CLIENT_ID: "google",
    GOOGLE_CLIENT_SECRET: "google-test",
    CAMPUS_CLIENT_ID: "campus",
    CAMPUS_CLIENT_SECRET: "campus-test\\n",
    UNUSED_CLIENT_SECRET: "other",
  }));
  if (process.env.MOUNT) files.set("SEER_CONNECTIONS", process.env.MOUNT);
  const filename = path => {
    if (!/^\\/run\\/secrets\\/[A-Z0-9_]+$/.test(path)) throw new Error();
    return path.slice("/run/secrets/".length);
  };
  fs.existsSync = path => files.has(filename(path));
  fs.readFileSync = path => files.get(filename(path));
  process.getuid = () => 1000;
  process.execve = (_file, _args, env) => {
    const prefixes = Object.keys(env).filter(k => k.endsWith("_CLIENT_ID")).map(k => k.slice(0,-10));
    if (prefixes.some(p => env[p+"_CLIENT_SECRET"] !== p.toLowerCase()+"-test") ||
        env.UNUSED_CLIENT_SECRET || !env.SEER_CONNECTIONS) throw new Error();
    console.log(JSON.stringify(prefixes.sort()));
  };
  syncBuiltinESMExports();
  process.argv = ["node","launch.mjs","web"];
  await import("data:text/javascript;base64," + source);
`;
function run(env) {
  return spawnSync(process.execPath, ["--input-type=module", "-e", launch], {
    encoding: "utf8",
    env: {
      BETTER_AUTH_URL: "https://authority.example.test",
      SEER_SERVICE_ORIGIN: "https://service.example.test",
      SEER_CONNECTIONS: "[]",
      ...env,
    },
  });
}

test("web loads only built-in and declared credentials, with the mounted manifest taking precedence", () => {
  const entries = JSON.stringify([null, { credentials: "../outside" },
    { id: "campus", adapter: "oidc", credentials: "CAMPUS", issuer: "https://campus.example.test" }], null, 2);
  for (const options of [{ SEER_CONNECTIONS: entries }, { MOUNT: entries }]) {
    const result = run(options);
    assert.equal(result.status, 0, result.stderr);
    assert.deepEqual(JSON.parse(result.stdout), ["CAMPUS", "GITHUB", "GOOGLE"]);
  }
  const overridden = run({ SEER_CONNECTIONS: entries, MOUNT: "[]" });
  assert.equal(overridden.status, 0, overridden.stderr);
  assert.deepEqual(JSON.parse(overridden.stdout), ["GITHUB", "GOOGLE"]);
  const malformed = run({ MOUNT: "invalid-input" });
  assert.equal(malformed.status, 1);
  assert.doesNotMatch(malformed.stderr, /invalid-input/);
});
