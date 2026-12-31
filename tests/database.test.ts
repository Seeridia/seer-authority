import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { boolean, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import EmbeddedPostgres from "embedded-postgres";
import type { PoolClient } from "pg";
import { published } from "@/server/access/rules";
import { createAuthority } from "@/server/authority";
import { connect } from "@/server/db";
import * as schema from "@/server/db/auth-schema";
import { migrateDatabase, migrationFailure } from "@/server/db/migrate";
import { sessionCookie } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

test("the isolated database shuts down only after all pooled clients disconnect", async (t) => {
  const fixture = await testDatabase();
  const stop = EmbeddedPostgres.prototype.stop;
  let remaining = 0;
  let pendingAtStop: number | undefined;
  t.mock.method(EmbeddedPostgres.prototype, "stop", async function (this: EmbeddedPostgres) {
    pendingAtStop = remaining;
    await stop.call(this);
  });
  const clients: PoolClient[] = [];
  try {
    for (let i = 0; i < 4; i++) {
      const client = await fixture.pool.connect();
      clients.push(client);
      remaining++;
      client.once("end", () => {
        remaining--;
      });
    }
  } finally {
    for (const client of clients) client.release();
    await fixture.close();
  }
  assert.equal(pendingAtStop, 0);
});

test("V01 · fresh and repeated migrations preserve a real PostgreSQL account", async (t) => {
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  const { pool } = fixture;
  await migrateDatabase(pool);
  const version = await pool.query("SHOW server_version_num");
  assert.ok(Number(version.rows[0].server_version_num) >= 170000);
  await pool.query(`INSERT INTO "user" (id, name, email, email_verified, created_at, updated_at)
    VALUES ('demo', 'Demo', 'case@example.test', true, now(), now())`);
  await migrateDatabase(pool);
  const result = await pool.query('SELECT id FROM "user"');
  assert.deepEqual(result.rows, [{ id: "demo" }]);
});

test("W6 · upgrading registered clients preserves explicit restrictions and never enrolls later clients", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "seer-bindings-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  await cp("drizzle", root, { recursive: true });
  const path = join(root, "meta/_journal.json");
  const journal = JSON.parse(await readFile(path, "utf8"));
  const tag = "0010_legacy_access_bindings";
  const index = journal.entries.findIndex((entry: { tag: string }) => entry.tag === tag);
  assert.ok(index > 0);
  journal.entries.length = index;
  await writeFile(path, JSON.stringify(journal));
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  const { pool } = fixture;
  await migrateDatabase(pool, root);
  await pool.query(`
    INSERT INTO oauth_client (id, client_id, redirect_uris)
      SELECT id, id, ARRAY['https://site.test/callback']
      FROM unnest(ARRAY['site','console','closed','orphan','late']) id;
    INSERT INTO client_policy (client_id, application, purpose, requires_private, required_group, enabled)
    VALUES ('site','site','reader',false,NULL,true),
           ('console','console','admin',true,'operators',true),
           ('closed','closed','reader',false,NULL,true),
           ('orphan',NULL,'reader',false,NULL,true);
  `);
  const closed = {
    clientId: "closed",
    fallback: false,
    privateNetwork: true,
    mfa: true,
    minutes: 10,
    origins: [],
    order: [],
  };
  await pool.query(
    "INSERT INTO published_access (version, document, actor) VALUES (4, $1, 'owner')",
    [{ rules: [], sets: [], apps: [closed] }],
  );
  await migrateDatabase(pool);
  const db = connect(pool);
  const current = await published(db);
  assert.equal(current.version, 5);
  assert.deepEqual(current.book.apps, [
    closed,
    {
      clientId: "console",
      registeredGroup: true,
      fallback: false,
      privateNetwork: true,
      mfa: true,
      minutes: 30,
      origins: [],
      order: [],
    },
    {
      clientId: "site",
      fallback: true,
      privateNetwork: false,
      mfa: false,
      minutes: 10080,
      origins: [],
      order: [],
    },
  ]);
  await pool.query(
    "INSERT INTO client_policy (client_id, application, purpose, enabled) VALUES ('late','late','reader',true)",
  );
  await migrateDatabase(pool);
  await pool.query(await readFile(join(root, `${tag}.sql`), "utf8"));
  assert.deepEqual(await published(db), current);
});

test("V01 · upgrade an identity-only snapshot without losing the prior user, credentials or session", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "seer-upgrade-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const journal = JSON.parse(await readFile("drizzle/meta/_journal.json", "utf8"));
  journal.entries = journal.entries.slice(0, 1);
  assert.equal(journal.entries[0].tag, "0000_identity");
  await mkdir(join(root, "meta"));
  await writeFile(join(root, "meta/_journal.json"), JSON.stringify(journal));
  await cp("drizzle/0000_identity.sql", join(root, "0000_identity.sql"));
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  const { pool } = fixture;
  await migrateDatabase(pool, root);
  const count = async () =>
    Number(
      (await pool.query("SELECT count(*) FROM pg_tables WHERE schemaname='public'")).rows[0].count,
    );
  assert.equal(await count(), 13);
  const settings = {
    origin: "https://upgrade.test",
    secret: randomBytes(32).toString("hex"),
  };
  // The pre-username client must issue its session using the historical
  // columns. Running the new adapter against a half-migrated DB is not an upgrade.
  const legacyUser = pgTable("user", {
    id: text("id").primaryKey(),
    name: text("name").notNull(),
    email: text("email").notNull(),
    emailVerified: boolean("email_verified").notNull(),
    image: text("image"),
    createdAt: timestamp("created_at").notNull(),
    updatedAt: timestamp("updated_at").notNull(),
    twoFactorEnabled: boolean("two_factor_enabled"),
  });
  const legacy = betterAuth({
    baseURL: settings.origin,
    secret: settings.secret,
    advanced: { cookiePrefix: "seer", useSecureCookies: true },
    emailAndPassword: { enabled: true },
    logger: { disabled: true },
    database: drizzleAdapter(connect(pool), {
      provider: "pg",
      schema: { ...schema, user: legacyUser },
      transaction: true,
    }),
  });
  const identity = {
    email: "upgrade@example.test",
    password: randomBytes(24).toString("base64url"),
  };
  const { headers, response } = await legacy.api.signUpEmail({
    body: { name: "Before", ...identity },
    returnHeaders: true,
  });
  const cookie = sessionCookie(headers);
  await pool.query(
    `insert into account(id,account_id,provider_id,user_id,updated_at)
    values ('upstream', 'legacy-invalid', 'github', $1, now())`,
    [response.user.id],
  );
  await assert.rejects(migrateDatabase(pool), (error) => {
    assert.match(
      migrationFailure(error),
      /^Migration blocked. 0016 bindings=1 duplicates=0 invalid=1 placeholders=0 ref=[a-f0-9-]{36}$/,
    );
    return true;
  });
  assert.equal(await count(), 13);
  await pool.query("UPDATE account SET account_id='8517' WHERE id='upstream'");
  await migrateDatabase(pool);
  assert.deepEqual(
    (await pool.query("SELECT user_id,account_id FROM account WHERE provider_id='github'")).rows,
    [{ user_id: response.user.id, account_id: "8517" }],
  );
  assert.equal(await count(), 44);
  const defaults = await pool.query(
    "SELECT platform_default, version FROM verification_settings WHERE id = 1",
  );
  assert.deepEqual(defaults.rows, [{ platform_default: "OTP", version: 1 }]);
  for (const table of [
    "connection_policy",
    "login_source",
    "security_key",
    "verification_preference",
    "personal_token",
    "management_request",
  ]) {
    assert.equal((await pool.query(`SELECT 1 FROM ${table}`)).rowCount, 0);
  }
  const server = createAuthority(pool, settings);
  assert.equal((await pool.query("SELECT 1 FROM access_principal")).rowCount, 0);
  const current = await server.auth.api.getSession({ headers: new Headers({ cookie }) });
  assert.ok(current?.user.id === response.user.id);
  const fresh = await server.auth.api.signInEmail({ body: identity });
  assert.ok(fresh.user.id === response.user.id);
  assert.equal((await pool.query('SELECT 1 FROM "user"')).rowCount, 1);
  const columns = await pool.query(
    "SELECT column_name FROM information_schema.columns WHERE table_name='browser_step' ORDER BY ordinal_position",
  );
  assert.deepEqual(
    columns.rows.map((row) => row.column_name),
    ["id", "key_hash", "claimed", "expires_at"],
  );
});

test("connection bindings are unique per issuer and Web can only append session sources", async (t) => {
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  const { pool } = fixture;
  await migrateDatabase(pool);
  const grants = await readFile("ops/grants.sql", "utf8");
  // Execute the privilege statements, excluding the psql-only restore preflight.
  const start = grants.indexOf("REVOKE CREATE ON SCHEMA public");
  assert.ok(start > 0);
  await pool.query(`
    CREATE ROLE seer_web;
    CREATE ROLE seer_mail;
    CREATE ROLE seer_backup;
    CREATE ROLE seer_keys;
    CREATE ROLE seer_operator;
    BEGIN;
    ${grants.slice(start).replaceAll(':"DBNAME"', '"postgres"')}`);
  const roles = await pool.query(`
    SELECT rolname AS role,
      has_table_privilege(rolname, 'connection_policy', 'SELECT') AS read_policy,
      has_table_privilege(rolname, 'connection_policy', 'UPDATE') AS write_policy,
      has_table_privilege(rolname, 'login_source', 'SELECT') AS read_source,
      has_table_privilege(rolname, 'login_source', 'INSERT') AS add_source,
      has_table_privilege(rolname, 'login_source', 'DELETE, UPDATE') OR
        has_table_privilege(rolname, 'connection_policy', 'DELETE') AS rewrite
    FROM pg_roles WHERE rolname LIKE 'seer_%' ORDER BY rolname`);
  assert.equal(roles.rowCount, 5);
  for (const row of roles.rows) {
    const web = row.role === "seer_web";
    const read = web || row.role === "seer_backup";
    assert.deepEqual(row, {
      role: row.role,
      read_policy: read,
      write_policy: web,
      read_source: read,
      add_source: web,
      rewrite: false,
    });
  }
  const client = await pool.connect();
  try {
    await client.query(`
      SET ROLE seer_web;
      INSERT INTO "user" (id,name,email,email_verified) VALUES
        ('a','a','a@example.test',true), ('b','b','b@example.test',true);
      INSERT INTO session (id,user_id,token,expires_at,updated_at)
        VALUES ('device','a','test-session',now()+interval '1 day',now());
      INSERT INTO login_source (session_id,method) VALUES ('device','password');
      INSERT INTO connection_policy (id,enabled,disabled_clients,version,generation,configuration)
        VALUES ('campus',false,'{}',2,2,'test');
      UPDATE connection_policy SET version=3 WHERE id='campus';`);
    const add = (id: string, issuer: string, subject: string, user: string) =>
      client.query(
        "INSERT INTO account (id,provider_id,account_id,user_id,updated_at) VALUES ($1,$2,$3,$4,now())",
        [id, `oidc:${issuer.repeat(43)}`, subject, user],
      );
    await add("one", "a", "same", "a");
    await add("two", "b", "same", "a");
    await assert.rejects(add("three", "a", "same", "b"), { code: "23505" });
    await assert.rejects(add("four", "a", "other", "a"), { code: "23505" });
    await assert.rejects(client.query("UPDATE login_source SET method='passkey'"), {
      code: "42501",
    });
    await assert.rejects(client.query("DELETE FROM connection_policy"), { code: "42501" });
    await client.query("DELETE FROM session WHERE id='device'");
    assert.equal((await client.query("SELECT 1 FROM login_source")).rowCount, 0);
  } finally {
    client.release(true);
  }
});
