import { sql } from "drizzle-orm";
import {
  check,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import type { Scope } from "../../lib/management";
import { user } from "./auth-schema";

const instant = (name: string) => timestamp(name, { withTimezone: true });

// Each secret is random. Only its keyed digest and the last four characters persist.
export const personalToken = pgTable(
  "personal_token",
  {
    id: text("id").primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text("name").notNull(),
    digest: text("digest").unique(),
    suffix: text("suffix").notNull(),
    previousDigest: text("previous_digest").unique(),
    previousUntil: instant("previous_until"),
    roleRevision: text("role_revision").notNull(),
    securityVersion: integer("security_version").notNull(),
    // Optimistic edits include renames. The grant version tracks only changes
    // that invalidate previously approved inputs or the credential itself.
    editVersion: integer("edit_version").notNull().default(1),
    version: integer("version").notNull().default(1),
    mode: text("mode", { enum: ["confirm", "automatic"] }).notNull(),
    scopes: jsonb("scopes").$type<Scope[]>().notNull(),
    apps: jsonb("apps").$type<string[]>(),
    networks: jsonb("networks").$type<string[]>().notNull(),
    state: text("state", { enum: ["active", "paused", "revoked"] })
      .notNull()
      .default("active"),
    createdAt: instant("created_at").notNull().defaultNow(),
    expiresAt: instant("expires_at"),
    lastUsedAt: instant("last_used_at"),
  },
  (t) => [index("personal_token_owner").on(t.userId, t.createdAt)],
);

export const managementRequest = pgTable(
  "management_request",
  {
    id: text("id").primaryKey(),
    tokenId: text("token_id")
      .notNull()
      .references(() => personalToken.id, { onDelete: "cascade" }),
    tokenVersion: integer("token_version").notNull(),
    keyHash: text("key_hash").notNull(),
    inputHash: text("input_hash").notNull(),
    method: text("method").notNull(),
    path: text("path").notNull(),
    action: text("action").notNull(),
    target: text("target").notNull(),
    source: text("source").notNull(),
    version: integer("version"),
    body: jsonb("body").$type<Record<string, unknown>>(),
    state: text("state", { enum: ["pending", "done", "denied"] }).notNull(),
    result: jsonb("result").$type<Record<string, unknown>>(),
    status: integer("status"),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    check(
      "management_request_result",
      sql`(${t.state} in ('pending','denied') and ${t.status} is null and ${t.result} is null) or (${t.state}='done' and ${t.status} is not null and ${t.status} between 200 and 299 and ${t.result} is not null and (${t.result}->>'operationId') is not distinct from ${t.id} and ${t.body} is null)`,
    ),
    uniqueIndex("management_key").on(t.tokenId, t.keyHash),
    index("management_pending").on(t.tokenId, t.state, t.expiresAt),
  ],
);
