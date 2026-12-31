import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
  check,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";
import { jwks, oauthClient, session, twoFactor, user } from "./auth-schema";

const subject = () =>
  text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" });
const client = () =>
  text("client_id")
    .notNull()
    .references(() => oauthClient.clientId, { onDelete: "cascade" });
const instant = (name: string) => timestamp(name, { withTimezone: true });

export const factorCounter = pgTable("factor_counter", {
  factorId: text("factor_id")
    .primaryKey()
    .references(() => twoFactor.id, { onDelete: "cascade" }),
  lastStep: bigint("last_step", { mode: "number" }).notNull(),
});

export const principal = pgTable("access_principal", {
  userId: subject().primaryKey(),
  disabled: boolean("disabled").notNull().default(false),
  securityVersion: integer("security_version").notNull().default(1),
  version: integer("version").notNull().default(1),
  challengeFailures: integer("challenge_failures").notNull().default(0),
  retryAt: instant("retry_at"),
  emailChangeUntil: instant("email_change_until"),
});

export const clientPolicy = pgTable(
  "client_policy",
  {
    clientId: client().primaryKey(),
    iconPixels: text("icon_pixels"),
    purpose: text("purpose", { enum: ["reader", "admin"] }).notNull(),
    requiredGroup: text("required_group"),
    application: text("application"),
    environment: text("environment").notNull().default("production"),
    listed: boolean("listed").notNull().default(false),
    // A null approval requires an explicit deployment manifest.
    registration: text("registration"),
    requiresPrivate: boolean("requires_private").notNull().default(false),
    delivery: text("delivery", { enum: ["external", "pending", "ready"] })
      .notNull()
      .default("external"),
    // A hand-off request changes the edit revision without invalidating live grants.
    revision: integer("revision").notNull().default(1),
    version: integer("version").notNull().default(1),
    enabled: boolean("enabled").notNull().default(false),
  },
  (table) => [
    index("client_environment").on(table.application, table.environment),
    check(
      "purpose_and_group",
      sql`(${table.purpose} = 'reader' AND ${table.requiredGroup} IS NULL)
    OR (${table.purpose} = 'admin' AND length(coalesce(${table.requiredGroup},'')) > 0)`,
    ),
  ],
);

export const membership = pgTable(
  "membership",
  {
    userId: subject(),
    group: text("group_key").notNull(),
    expiresAt: instant("expires_at"),
    expiryNote: text("expiry_note"),
    assignedBy: text("assigned_by"),
    assignedAt: instant("assigned_at").notNull().defaultNow(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.group] })],
);

export const grantVersion = pgTable(
  "grant_version",
  {
    userId: subject(),
    clientId: client(),
    version: integer("version").notNull().default(1),
  },
  (table) => [primaryKey({ columns: [table.userId, table.clientId] })],
);

export const pending = pgTable(
  "auth_transaction",
  {
    id: text("id").primaryKey(),
    userId: subject(),
    clientId: client(),
    // Do not assume a cookie value or subject is a provider session ID.
    sessionId: text("session_id").notNull(),
    requestHash: text("request_hash").notNull(),
    nonceHash: text("nonce_hash").notNull(),
    connectionVersion: text("connection_version"),
    securityVersion: integer("security_version").notNull(),
    policyVersion: integer("policy_version").notNull(),
    grantVersion: integer("grant_version").notNull(),
    state: text("state", {
      enum: [
        "pending",
        "verified",
        "selecting",
        "consenting",
        "code_issued",
        "redeemed",
        "admitted",
        "denied",
        "revoked",
      ],
    }).notNull(),
    verifiedAt: instant("verified_at"),
    expiresAt: instant("expires_at").notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("request_nonce").on(table.clientId, table.nonceHash),
    index("transaction_session").on(table.sessionId),
    index("transaction_owner").on(table.userId, table.clientId),
    index("transaction_expiry").on(table.expiresAt),
  ],
);

export const serviceBinding = pgTable("service_binding", {
  keyHash: text("key_hash").primaryKey(),
  clientId: client(),
  expiresAt: instant("expires_at").notNull(),
  disabled: boolean("disabled").notNull().default(false),
});

export const admission = pgTable(
  "admission",
  {
    id: text("id").primaryKey(),
    transactionId: text("transaction_id")
      .notNull()
      .unique()
      .references(() => pending.id, { onDelete: "cascade" }),
    startedAt: instant("started_at").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
    releasedAt: instant("released_at"),
  },
  (table) => [index("admission_expiry").on(table.expiresAt)],
);

// Store only the digest of the per-step encrypted, HttpOnly cookie.
// Even a restored cookie cannot reopen a consumed step.
export const browserStep = pgTable(
  "browser_step",
  {
    id: text("id").primaryKey(),
    keyHash: text("key_hash").notNull().unique(),
    claimed: boolean("claimed").notNull().default(false),
    expiresAt: instant("expires_at").notNull(),
  },
  (table) => [index("browser_step_expiry").on(table.expiresAt)],
);

// Challenge digests live in Better Auth's verification table. Only the
// delivery worker can open the encrypted, short-lived payload of each job.
export const mailJob = pgTable(
  "mail_job",
  {
    id: text("id").primaryKey(),
    payload: text("payload"),
    ownerHash: text("owner_hash"),
    proofHash: text("proof_hash"),
    status: text("status", {
      enum: ["queued", "sending", "sent", "unknown", "expired"],
    })
      .default("queued")
      .notNull(),
    createdAt: instant("created_at").defaultNow().notNull(),
    expiresAt: instant("expires_at").notNull(),
  },
  (table) => [index("mail_pending").on(table.status, table.createdAt)],
);

export const attempts = pgTable(
  "identity_attempt",
  {
    bucket: text("bucket").primaryKey(),
    hits: integer("hits").notNull(),
    expiresAt: instant("expires_at").notNull(),
  },
  (table) => [index("attempt_expiry").on(table.expiresAt)],
);

export const authorityAdmin = pgTable("authority_admin", {
  revision: text("revision").notNull().default(sql`gen_random_uuid()::text`),
  userId: subject().primaryKey(),
  createdAt: instant("created_at").notNull().defaultNow(),
});

export const directoryGroup = pgTable("access_group", {
  key: text("key").primaryKey(),
  name: text("name").notNull(),
  version: integer("version").notNull().default(1),
  createdAt: instant("created_at").notNull().defaultNow(),
});

export const adminSession = pgTable(
  "admin_session",
  {
    id: text("id").primaryKey(),
    userId: subject(),
    sessionId: text("session_id")
      .notNull()
      .unique()
      .references(() => session.id, { onDelete: "cascade" }),
    roleRevision: text("role_revision").notNull(),
    securityVersion: integer("security_version").notNull(),
    verifiedAt: instant("verified_at"),
    createdAt: instant("created_at").notNull().defaultNow(),
    lastActive: instant("last_active").notNull().defaultNow(),
    expiresAt: instant("expires_at").notNull(),
  },
  (t) => [index("admin_session_owner").on(t.userId)],
);

export const operation = pgTable(
  "admin_operation",
  {
    id: text("id").primaryKey(),
    userId: subject(),
    scope: text("scope").notNull(),
    keyHash: text("key_hash").notNull(),
    inputHash: text("input_hash").notNull(),
    action: text("action").notNull(),
    target: text("target").notNull(),
    targetVersion: integer("target_version"),
    approvalRole: text("approval_role"),
    approvalSecurity: integer("approval_security"),
    state: text("state", {
      enum: ["challenge", "pending", "done", "failed", "unknown"],
    }).notNull(),
    challenge: text("challenge").unique(),
    provedAt: instant("proved_at"),
    expiresAt: instant("expires_at").notNull(),
    status: integer("status"),
    result: jsonb("result").$type<Record<string, unknown>>(),
    createdAt: instant("created_at").notNull().defaultNow(),
  },
  (t) => [
    uniqueIndex("command_key").on(t.userId, t.keyHash),
    index("operation_by_state").on(t.state, t.expiresAt),
  ],
);

export const auditEvent = pgTable(
  "audit_event",
  {
    id: text("id").primaryKey(),
    at: instant("at").notNull().defaultNow(),
    requestId: text("request_id").notNull(),
    actor: text("actor"),
    tokenId: text("token_id"),
    source: text("source"),
    target: text("target"),
    action: text("action").notNull(),
    decision: text("decision", {
      enum: ["allowed", "denied", "pending", "failed"],
    }).notNull(),
    reason: text("reason").notNull(),
    resource: text("resource"),
    operationId: text("operation_id"),
  },
  (t) => [
    index("event_token").on(t.tokenId, t.at),
    index("event_chronology").on(t.at, t.id),
    index("event_target").on(t.target, t.at),
    index("event_actor").on(t.actor, t.at),
    index("event_kind").on(t.action, t.decision, t.at),
  ],
);

// A notice can invalidate only one already-issued admission. Rejoining the same
// group produces a new admission and a late delivery cannot touch it.
export const outbox = pgTable(
  "revocation_outbox",
  {
    id: text("id").primaryKey(),
    accessId: text("access_id").notNull(),
    operationId: text("operation_id"),
    clientId: text("client_id").notNull(),
    createdAt: instant("created_at").notNull().defaultNow(),
    state: text("state", { enum: ["ready", "leased", "sent", "failed"] })
      .notNull()
      .default("ready"),
    attempts: integer("attempts").notNull().default(0),
    version: integer("version").notNull().default(1),
    lease: text("lease"),
    due: instant("due").notNull().defaultNow(),
    sentAt: instant("sent_at"),
  },
  (t) => [
    index("notice_operation").on(t.operationId),
    uniqueIndex("notice_once").on(t.accessId, t.clientId),
    index("notice_ready").on(t.clientId, t.state, t.due),
  ],
);

export const signingRollover = pgTable(
  "signing_rollover",
  {
    algorithm: text("algorithm").primaryKey(),
    previousId: text("previous_id")
      .notNull()
      .references(() => jwks.id),
    nextId: text("next_id")
      .notNull()
      .references(() => jwks.id),
    publishedAt: instant("published_at").notNull().defaultNow(),
    activatedAt: instant("activated_at"),
  },
  (t) => [
    check("rollover_algorithm", sql`${t.algorithm}='RS256' and ${t.previousId}<>${t.nextId}`),
  ],
);

export const publishedAccess = pgTable("published_access", {
  version: integer("version").primaryKey(),
  document: jsonb("document").$type<import("../../lib/policy").Book>().notNull(),
  at: instant("at").notNull().defaultNow(),
  actor: text("actor").notNull(),
});
export const accessTests = pgTable("access_tests", {
  key: text("key").primaryKey(),
  version: integer("version").notNull(),
  cases: jsonb("cases").$type<import("../../lib/policy").TestCase[]>().notNull(),
});
export { connectionPolicy, loginSource } from "./connection-schema";
export { managementRequest, personalToken } from "./management-schema";
export { portalEvent, portalFavorite, portalPreference } from "./portal-schema";
export {
  securityKey,
  verificationPreference,
  verificationSettings,
} from "./verification-schema";
