import assert from "node:assert/strict";
import { type ExecFileException, execFile } from "node:child_process";
import { randomBytes } from "node:crypto";
import { test } from "node:test";
import { catalog } from "@/server/admin/catalog";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { statusReport } from "@/server/ops/readback";
import { deployLabClients, registerClient, registerUser } from "./support/fixtures";
import { laboratory } from "./support/https";
import { testDatabase } from "./support/postgres";

test("Readback accepts an empty installation, optional application/environment targets and rejects drift", async (t) => {
  const db = await testDatabase();
  t.after(() => db.close());
  await migrateDatabase(db.pool);
  const lab = await laboratory();
  t.after(() => lab.close());
  const { origin, serviceOrigin } = lab;
  const serviceIngressKey = randomBytes(32).toString("hex");
  const application = "example-client";
  const app = createAuthority(db.pool, {
    origin,
    serviceOrigin,
    serviceIngressKey,
    secret: randomBytes(32).toString("hex"),
    catalog: catalog(JSON.stringify({ [application]: [`${lab.reader}/callback`] })),
  });
  for (const url of [origin, serviceOrigin]) {
    lab.handlers.set(url, async (_req, res, addr) => {
      const result = await app.handle(
        new Request(addr, {
          headers:
            addr.origin === serviceOrigin ? { "x-seer-service-ingress": serviceIngressKey } : {},
        }),
      );
      res.writeHead(result.status, { "content-type": "application/json" });
      res.end(await result.text());
    });
  }
  async function check(expected: number, ...args: string[]) {
    const { code, output } = await new Promise<{ code: number | string; output: string }>(
      (resolve) => {
        execFile(
          process.execPath,
          [
            "--import",
            "tsx",
            "--import",
            "./tests/support/local-resolver.mjs",
            "scripts/readback.ts",
            ...args,
          ],
          {
            timeout: 15000,
            encoding: "utf8",
            env: {
              NODE_ENV: "test",
              PATH: process.env.PATH,
              NODE_EXTRA_CA_CERTS: lab.trustRoot,
              SEER_OPS_CA_FILE: lab.trustRoot,
              SEER_OPS_CLIENT_CERT_FILE: lab.trustRoot,
              SEER_OPS_CLIENT_KEY_FILE: lab.testTlsKey,
              SEER_OPS_PORT: new URL(serviceOrigin).port,
              SEER_SERVICE_ORIGIN: serviceOrigin,
              BETTER_AUTH_URL: origin,
            },
          },
          (error: ExecFileException | null, stdout: string) =>
            resolve({ code: error ? (error.code ?? -1) : 0, output: stdout }),
        );
      },
    );
    assert.equal(code, expected);
    return statusReport.parse(JSON.parse(output));
  }
  assert.deepEqual((await check(0)).clients, []);
  const owner = await registerUser(app, "observer");
  const site = await registerClient(app, owner, "reader", lab.reader);
  await deployLabClients(app, { [application]: site });
  const report = await check(0, application, `${application}/test`);
  assert.equal(report.clients[0]?.active, true);
  assert.equal(report.unregistered, 0);
  for (const value of [
    site.id,
    site.secret,
    site.callback,
    site.service,
    lab.issuer,
    serviceIngressKey,
  ])
    assert.equal(JSON.stringify(report).includes(value), false);
  await check(2, `${application}/staging`);
  await db.pool.query("UPDATE oauth_client SET require_pkce=false WHERE client_id=$1", [site.id]);
  const mismatch = await check(2);
  assert.equal(mismatch.clients[0]?.active, false);
  assert.equal(mismatch.clients[0]?.configured, false);
  await db.pool.query("DELETE FROM client_policy WHERE client_id=$1", [site.id]);
  assert.equal((await check(2)).unregistered, 1);
});
