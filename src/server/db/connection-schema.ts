import { sql } from "drizzle-orm";
import { boolean, check, index, integer, pgTable, text } from "drizzle-orm/pg-core";
import { session } from "./auth-schema";

// No row means the initial policy (version 1). Never delete a policy on disable:
// re-enabling it must not revive a previous browser proof.
export const connectionPolicy = pgTable(
  "connection_policy",
  {
    id: text("id").primaryKey(),
    enabled: boolean("enabled").notNull(),
    clients: text("clients").array(),
    disabledClients: text("disabled_clients").array().notNull(),
    version: integer("version").notNull(),
    generation: integer("generation").notNull(),
    configuration: text("configuration").notNull(),
    emergency: boolean("emergency").notNull().default(false),
  },
  (t) => [
    check("connection_id", sql`${t.id} ~ '^[a-z][a-z0-9-]{0,31}$'`),
    check("connection_version", sql`${t.version} > 1`),
    check("connection_generation", sql`${t.generation} between 1 and ${t.version}`),
    check("connection_emergency", sql`not (${t.enabled} and ${t.emergency})`),
  ],
);

// The account reference is immutable evidence, not a cascading foreign key.
// Unlinking must never turn an external session into an unknown legacy one.
export const loginSource = pgTable(
  "login_source",
  {
    sessionId: text("session_id")
      .primaryKey()
      .references(() => session.id, { onDelete: "cascade" }),
    method: text("method").notNull(),
    accountId: text("account_id"),
    version: text("version"),
  },
  (t) => [
    index("login_source_method").on(t.method),
    check("login_method", sql`${t.method} ~ '^[a-z][a-z0-9-]{0,31}$'`),
    check(
      "login_binding",
      sql`case when ${t.method} in ('password', 'passkey', 'email')
        then ${t.accountId} is null and ${t.version} is null
        else ${t.accountId} is not null and ${t.version} is not null end`,
    ),
  ],
);
