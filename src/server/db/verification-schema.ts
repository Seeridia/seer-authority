import { sql } from "drizzle-orm";
import { bigint, check, index, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";
import { user } from "./auth-schema";

const owner = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
export const verificationMethods = ["OTP", "SecurityKey"] as const;
export type VerificationMethod = (typeof verificationMethods)[number];

// Second factors never participate in Better Auth's passwordless passkey lookup.
export const securityKey = pgTable(
  "security_key",
  {
    id: text("id").primaryKey(),
    userId: owner(),
    name: text("name").notNull(),
    credentialId: text("credential_id").notNull().unique(),
    publicKey: text("public_key").notNull(),
    counter: bigint("counter", { mode: "number" }).notNull(),
    userHandle: text("user_handle").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("security_key_owner").on(t.userId),
    check("security_key_counter", sql`${t.counter} between 0 and 4294967295`),
  ],
);

// Following the platform default means no override row.
export const verificationPreference = pgTable(
  "verification_preference",
  {
    userId: owner().primaryKey(),
    method: text("method", { enum: verificationMethods }).notNull(),
  },
  (t) => [check("verification_preference_method", sql`${t.method} in ('OTP', 'SecurityKey')`)],
);

export const verificationSettings = pgTable(
  "verification_settings",
  {
    id: integer("id").primaryKey(),
    platformDefault: text("platform_default", { enum: verificationMethods }).notNull(),
    version: integer("version").notNull().default(1),
  },
  (t) => [
    check("verification_settings_singleton", sql`${t.id} = 1`),
    check("verification_settings_method", sql`${t.platformDefault} in ('OTP', 'SecurityKey')`),
  ],
);
