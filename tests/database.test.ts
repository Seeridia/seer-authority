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
import { migrateDatabase } from "@/server/db/migrate";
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
  await migrateDatabase(pool);
  assert.equal(await count(), 42);
  const defaults = await pool.query(
    "SELECT platform_default, version FROM verification_settings WHERE id = 1",
  );
  assert.deepEqual(defaults.rows, [{ platform_default: "OTP", version: 1 }]);
  for (const table of [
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
