import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { once } from "node:events";
import { cp, mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { URI } from "otpauth";
import { Pool } from "pg";
import "tsx/esm";
import { listeners } from "./edge.mjs";
import { discovery, failureReason, probe, ready } from "./health.mjs";

const { testDatabase } = await import("../tests/support/postgres.ts");
const { registerUser } = await import("../tests/support/fixtures.ts");
const { createAuthority } = await import("../src/server/authority.ts");
const { migrateDatabase } = await import("../src/server/db/migrate.ts");
const { bootstrapAdmin } = await import("../src/server/identity/bootstrap.ts");
const { connect } = await import("../src/server/db/index.ts");
const { maintain } = await import("../src/server/ops/maintenance.ts");

async function bind(server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  return server.address().port;
}

test("health diagnostics expose only the failure category or HTTP status", async (t) => {
  const origin = "https://id.example.test";
  const server = createServer((_req, res) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  });
  t.after(() => server.close());
  let status = 503;
  let body = "private response";
  const port = await bind(server);
  const check = reason => assert.rejects(ready(origin, origin, port, { proof: "test" }),
    error => failureReason(error) === reason);
  await check("http-503");
  status = 404;
  await check("http-404");
  status = 200;
  await check("response");
  body = JSON.stringify({ status: "ready", issuerFingerprint: "invalid" });
  await check("identity");
  assert.equal(failureReason(Object.assign(new Error("private path"), { code: "EACCES" })), "mount");
  assert.equal(failureReason(new Error("private error")), "config");
});

test("fresh database, isolated jobs, first admin seal and verified mTLS readiness", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "seer-deploy-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const origin = "https://id.example.test";
  const service = "https://access.id.example.test";
  await cp(new URL("./setup.mjs", import.meta.url), join(root, "setup.mjs"));
  assert.equal(spawnSync(process.execPath, [join(root, "setup.mjs"), "--origin", origin]).status, 0);
  const read = path => readFile(join(root, ".state", path), "utf8");
  const secret = await read("web/BETTER_AUTH_SECRET");
  const lab = await testDatabase();
  const pools = [];
  const sockets = [];
  t.after(async () => {
    for (const server of sockets) {
      server.closeAllConnections();
      await new Promise(resolve => server.close(resolve));
    }
    await Promise.all(pools.map(pool => pool.end()));
    await lab.close();
  });
  const poolFor = async (role) => {
    const url = new URL(lab.url);
    url.pathname = "/authority";
    if (role) {
      url.username = "seer_" + role;
      url.password = await read("db/" + role);
    }
    const pool = new Pool({ connectionString: url.href, max: 2, connectionTimeoutMillis: 3000 });
    pools.push(pool);
    return pool;
  };
  await lab.pool.query("CREATE DATABASE authority");
  const admin = await poolFor();
  const roles = await readFile(new URL("./roles.sql", import.meta.url), "utf8");
  await admin.query(roles.replace("/run/seed/db/", join(root, ".state/db/").replaceAll("'", "''")));
  const owner = await poolFor("migrate");
  await migrateDatabase(owner);
  // The embedded server ships without psql. CI exercises its recovery guard and variables.
  const sql = await readFile(new URL("../ops/grants.sql", import.meta.url), "utf8");
  const grants = "BEGIN;\n" + sql.slice(sql.indexOf("REVOKE CREATE")).replaceAll(':"DBNAME"', '"authority"');
  await owner.query(grants);
  await migrateDatabase(owner);
  await owner.query(grants);

  const web = await poolFor("web");
  const operator = await poolFor("operator");
  const keys = await poolFor("keys");
  const mail = await poolFor("mail");
  const backup = await poolFor("backup");
  const denied = (pool, query) => assert.rejects(pool.query(query), { code: "42501" });
  for (const pool of [owner, web, operator, keys, mail, backup]) {
    const { rows } = await pool.query("SELECT rolsuper, rolcreaterole, rolcreatedb, rolbypassrls FROM pg_roles WHERE rolname = current_user");
    assert.deepEqual(Object.values(rows[0]), [false, false, false, false]);
    if (pool !== owner) await denied(pool, "CREATE TABLE public.unwanted(x int)");
  }
  await denied(web, "SET ROLE seer_migrate");
  await denied(web, "DELETE FROM jwks");
  await denied(web, "UPDATE audit_event SET action='changed'");
  await denied(web, "SELECT * FROM drizzle.__drizzle_migrations");
  await denied(operator, "SELECT * FROM jwks");
  await denied(keys, 'SELECT * FROM "user"');
  await denied(mail, "SELECT value FROM verification");
  await denied(backup, "DELETE FROM session");
  await backup.query("SELECT * FROM drizzle.__drizzle_migrations");
  await mail.query("SELECT * FROM mail_job FOR UPDATE SKIP LOCKED");

  const ensure = () => spawnSync(process.execPath, ["--import", "tsx", "deploy/ensure-keys.mjs"], {
    encoding: "utf8",
    env: { ...process.env, BETTER_AUTH_TELEMETRY: "false", BETTER_AUTH_URL: origin,
      BETTER_AUTH_SECRET: secret, DATABASE_URL: keys.options.connectionString },
  });
  assert.equal(ensure().status, 0);
  const kid = async () => (await web.query("SELECT id FROM jwks")).rows;
  const initial = await kid();
  assert.equal(initial.length, 1);
  assert.equal(ensure().status, 0);
  assert.deepEqual(await kid(), initial);

  const settings = { origin, secret, serviceOrigin: service,
    privateIngressKey: await read("web/SEER_PRIVATE_INGRESS_KEY"),
    serviceIngressKey: await read("web/SEER_SERVICE_INGRESS_KEY") };
  const authority = createAuthority(web, settings);
  const member = await registerUser(authority, randomUUID());
  await denied(web, 'INSERT INTO authority_admin(user_id) SELECT id FROM "user"');
  const headers = new Headers({ cookie: member.cookie });
  const { password } = member;
  const enrollment = await authority.auth.api.enableTwoFactor({ headers, body: { password } });
  const device = URI.parse(enrollment.totpURI);
  await authority.auth.api.verifyTOTP({ headers, body: { code: device.generate({ timestamp: Date.now() - 30000 }) } });
  const lookup = email => spawnSync(process.execPath, ["deploy/lookup.mjs"], {
    encoding: "utf8", input: email, env: { DATABASE_URL: operator.options.connectionString },
  });
  assert.notEqual(lookup("absent@example.test").status, 0);
  const found = lookup(member.email);
  assert.equal(found.status, 0);
  assert.equal(found.stdout.trim(), member.id);
  const target = { userId: member.id, file: join(root, ".state/bootstrap/first-admin") };
  const issue = () => bootstrapAdmin(connect(operator), settings, { ...target, action: "issue" });
  assert.equal(await issue(), "issued");
  const proof = { password, code: device.generate(), backupCode: enrollment.backupCodes[0] };
  assert.equal(await bootstrapAdmin(connect(operator), settings, { ...target, action: "complete", proof }), "completed");
  assert.equal(await issue(), "denied");
  assert.equal((await maintain(connect(operator))).applied, false);

  const upstream = createServer(async (req, res) => {
    const response = await authority.handle(new Request("https://" + req.headers.host + req.url, { headers: req.headers }));
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
  });
  sockets.push(upstream);
  const port = await bind(upstream);
  const material = {};
  for (const name of ["SEER_SERVICE_INGRESS_KEY", "SEER_PRIVATE_INGRESS_KEY", "public.key", "public.crt",
    "service.key", "service.crt", "private.ca", "service.ca", "ops.ca"])
    material[name] = (await read("edge/" + name)).trimEnd();
  const env = { BETTER_AUTH_URL: origin, SEER_SERVICE_ORIGIN: service };
  assert.throws(() => listeners(name => name === "ops.ca" ? material["service.ca"] : material[name], env, port));
  const ports = {};
  let opsConnections = 0;
  for (const { listener, edge } of listeners(name => material[name], env, port)) {
    if (edge === "ops") listener.on("secureConnection", () => opsConnections++);
    sockets.push(listener);
    ports[edge] = await bind(listener);
  }
  const ca = await read("authority/tls.ca");
  const client = async name => ({ ca, cert: await read("clients/" + name + "-client.crt"),
    key: await read("clients/" + name + "-client.key") });
  await discovery(origin, ports.public, { ca });
  const jwks = await probe(origin, ports.public, "/api/auth/jwks", { ca });
  assert.equal(jwks.keys.length, 1);
  assert.equal(jwks.keys[0].kid, initial[0].id);
  assert.equal(jwks.keys[0].kty, "RSA");
  assert.ok(!("d" in jwks.keys[0]));
  await discovery(origin, ports.public, { ca: material["public.crt"], pinLeaf: true });
  await discovery(origin, ports.private, await client("private"));
  await ready(origin, service, port, { proof: settings.serviceIngressKey });
  await ready(origin, service, ports.ops, await client("ops"));
  assert.equal(opsConnections, 1);
  await assert.rejects(ready(origin, service, ports.ops, { ca }));
  await assert.rejects(ready(origin, service, ports.ops, await client("service")));
  assert.equal(opsConnections, 1);
  await ready(origin, service, ports.ops, await client("ops"));
  assert.equal(opsConnections, 2);
  await assert.rejects(probe(origin, ports.public, "/internal/health/ready", { ca }));
  await keys.query("DELETE FROM jwks");
  assert.notEqual(ensure().status, 0);
});
