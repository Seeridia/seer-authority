import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { cp, mkdtemp, readFile, rm, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { parseEnv } from "node:util";

test("setup protects database passwords, separates roots and refuses overwrite", async t => {
  const cwd = await mkdtemp(join(tmpdir(), "seer-setup-"));
  t.after(() => rm(cwd, { recursive: true, force: true }));
  await cp(new URL("./setup.mjs", import.meta.url), join(cwd, "setup.mjs"));
  const run = (...args) => spawnSync(process.execPath, ["setup.mjs", "--origin", ...args], {
    cwd, encoding: "utf8",
  });
  const origin = "https://id.example.test";
  for (const invalid of ["http://id.example.test", origin + "/", origin + "/path", "https://id-.test"])
    assert.notEqual(run(invalid).status, 0);
  assert.notEqual(run(origin, "--service", origin + ":9443").status, 0);
  const first = run(origin);
  assert.equal(first.status, 0);
  const get = name => readFile(join(cwd, ".state", name), "utf8");
  const mode = async path => (await stat(join(cwd, path))).mode & 0o777;
  const secret = await get("web/BETTER_AUTH_SECRET");
  const config = await readFile(join(cwd, ".env"), "utf8");
  const env = parseEnv(config);
  assert.match(env.COMPOSE_PROJECT_NAME, /^seer-[0-9a-f]{16}$/);
  assert.equal(env.SEER_UID, String(process.getuid()));
  assert.equal(env.SEER_GID, String(process.getgid()));
  assert.equal(await mode(".env"), 0o600);
  assert.equal(await mode(".state"), 0o700);
  assert.equal(await mode(".state/db/password"), 0o600);
  const secrets = new Set([secret, await get("db/password")]);
  for (const role of ["web", "migrate", "operator", "keys", "mail", "backup"]) {
    const pass = await get("db/" + role);
    assert.equal(await mode(".state/db/" + role), 0o600);
    secrets.add(pass);
    if (role === "backup") continue;
    const url = new URL(await get(role + "/DATABASE_URL"));
    assert.equal(url.username, "seer_" + role);
    assert.equal(url.host, "db:5432");
    assert.equal(url.pathname, "/authority");
    assert.ok(url.password === pass);
    assert.equal(await mode(".state/" + role), 0o700);
    assert.equal(await mode(".state/" + role + "/DATABASE_URL"), 0o600);
  }
  assert.equal(secrets.size, 8);
  for (const value of secrets)
    assert.ok(value.length >= 32 && !(first.stdout + first.stderr + config).includes(value));
  const cert = async path => new X509Certificate(await get(path));
  assert.equal((await cert("edge/public.crt")).checkHost("id.example.test"), "id.example.test");
  for (const edge of ["private", "service", "ops"]) {
    const client = await cert("clients/" + edge + "-client.crt");
    assert.ok(client.verify((await cert("edge/" + edge + ".ca")).publicKey));
    assert.ok(!client.verify((await cert("authority/tls.ca")).publicKey));
  }
  assert.notEqual(run(origin).status, 0);
  assert.ok(secret === await get("web/BETTER_AUTH_SECRET"));
});
