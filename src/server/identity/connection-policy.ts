import { AsyncLocalStorage } from "node:async_hooks";
import { and, count, eq, gt, inArray, isNull, sql } from "drizzle-orm";
import type { Actor, Tx } from "../access/eligibility";
import type { Settings } from "../authority";
import type { Database } from "../db";
import { account, oauthAccessToken, oauthRefreshToken, session, user } from "../db/auth-schema";
import { clientPolicy, connectionPolicy, loginSource } from "../db/schema";
import { digest } from "../provider/request";
import { type Connection, connections } from "./providers";

export const connectionSettings = new AsyncLocalStorage<Settings>();

export type ConnectionPolicy = {
  id: string;
  enabled: boolean;
  clients: string[] | null;
  disabledClients: string[];
  version: number;
  emergency?: boolean;
};
export type ConnectionImpact = {
  bindings: number;
  orphans: number;
  sessions: number;
  unknown: number;
};
type Stored = typeof connectionPolicy.$inferSelect;
type Source = { id: string; accountId: string; version: string };
const localMethods = new Set(["password", "passkey", "email"]);
const reserved = new Set([...localMethods, "credential", "connections", "factor", "qq"]);

function externalId(id: string) {
  return /^[a-z][a-z0-9-]{0,31}$/.test(id) && !reserved.has(id);
}

function ready(c: Connection) {
  if (!c.provider || !c.revision || c.status !== "ready" || !externalId(c.id)) return false;
  if (c.id === "github") return c.adapter === "github" && c.providerId === "github";
  return (
    c.adapter === (c.id === "google" ? "google" : "oidc") && /^oidc:[\w-]{43}$/.test(c.providerId)
  );
}

function configuration(c: Connection) {
  return digest(JSON.stringify([c.id, c.adapter, c.providerId, c.revision]));
}

function policyFor(c: Connection, row?: Stored): ConnectionPolicy {
  return {
    id: c.id,
    enabled:
      ready(c) && (row ? row.enabled && row.configuration === configuration(c) : c.id === "github"),
    clients: row?.clients ?? null,
    disabledClients: row?.disabledClients ?? [],
    version: row?.version ?? 1,
    emergency: row?.emergency ?? false,
  };
}

function permits(policy: ConnectionPolicy, clientId?: string) {
  return (
    policy.enabled &&
    (clientId === undefined ||
      ((policy.clients === null || policy.clients.includes(clientId)) &&
        !policy.disabledClients.includes(clientId)))
  );
}

async function stored(db: Database, id: string) {
  const [row] = await db.select().from(connectionPolicy).where(eq(connectionPolicy.id, id));
  return row;
}

export async function readConnectionPolicy(
  db: Database,
  settings: Settings,
  id: string,
): Promise<ConnectionPolicy> {
  const c = connections(settings).find((item) => item.id === id);
  if (!c) throw new Error("Unknown connection");
  return policyFor(c, await stored(db, id));
}

export async function allowedConnections(
  db: Database,
  settings: Settings,
  clientId?: string,
): Promise<Connection[]> {
  const policies = new Map((await db.select().from(connectionPolicy)).map((row) => [row.id, row]));
  return connections(settings).filter((c) => permits(policyFor(c, policies.get(c.id)), clientId));
}

// A missing policy row cannot be locked with FOR SHARE. Hold this shared lock
// through proof consumption and issuance, including the first policy edit.
async function lockPolicies(db: Database) {
  await db.execute(sql`select pg_advisory_xact_lock_shared(417740604)`);
}

export async function connectionVersion(
  db: Database,
  settings: Settings,
  id: string,
  clientId?: string,
): Promise<string | undefined> {
  const c = connections(settings).find((item) => item.id === id);
  if (!c || !ready(c)) return;
  await lockPolicies(db);
  const row = await stored(db, id);
  const policy = policyFor(c, row);
  if (!permits(policy, clientId)) return;
  // A browser proof binds every policy edit. A session keeps only the
  // configuration and disable generation, so unrelated app edits do not
  // sign out users of clients which still allow this connection.
  const generation = digest(`${configuration(c)}.${row?.generation ?? 1}`);
  return `${generation}.${policy.version}`;
}

export async function recordLoginSource(
  tx: Tx,
  sessionId: string,
  method: string,
  source?: Source,
): Promise<void> {
  if (source ? source.id !== method || !externalId(method) : !localMethods.has(method))
    throw new Error("Invalid login source");
  await tx.insert(loginSource).values({
    sessionId,
    method,
    accountId: source?.accountId,
    version: source?.version.split(".")[0],
  });
}

// Undefined refuses a new grant. Local methods need no upstream snapshot.
export async function authorizationSource(
  tx: Tx,
  actor: Actor,
): Promise<string | null | undefined> {
  const [source] = await tx
    .select()
    .from(loginSource)
    .where(eq(loginSource.sessionId, actor.sessionId));
  const settings = connectionSettings.getStore();
  if (!source) {
    // Legacy sessions have no trustworthy method. Any restriction requires
    // fresh authentication. Even a later relaxation must not revive a step.
    await lockPolicies(tx);
    const policies = await tx.select().from(connectionPolicy).orderBy(connectionPolicy.id);
    if (!policies.length) return null;
    if (!settings) return;
    const available = new Map(connections(settings).map((c) => [c.id, c]));
    for (const row of policies) {
      const c = available.get(row.id);
      if (!c || !permits(policyFor(c, row), actor.clientId)) return;
    }
    return digest(JSON.stringify(policies.map(({ id, version }) => [id, version])));
  }
  if (localMethods.has(source.method)) return null;
  if (!settings || !source.accountId || !source.version) return;
  const c = connections(settings).find((item) => item.id === source.method);
  if (!c) return;
  const version = await connectionVersion(tx, settings, c.id, actor.clientId);
  if (!version || source.version !== version.split(".")[0]) return;
  const [binding] = await tx
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.id, source.accountId),
        eq(account.providerId, c.providerId),
        eq(account.userId, actor.userId),
      ),
    )
    .for("share");
  if (binding) return version;
}

export async function connectionImpact(
  db: Database,
  settings: Settings,
  id: string,
): Promise<ConnectionImpact> {
  const c = connections(settings).find((item) => item.id === id);
  if (!c) throw new Error("Unknown connection");
  const other = (await allowedConnections(db, settings))
    .filter((item) => item.id !== id)
    .map((item) => item.providerId);
  const [owners] = await db
    .select({
      bindings: count(),
      orphans: sql<number>`count(*) filter (where
        not (${!!settings.mailer} and ${user.emailVerified} and ${user.email} !~* '(@|\\.)invalid\\.?$')
        and not exists (select from passkey where user_id = ${user.id})
        and not exists (select from account a where a.user_id = ${user.id} and
          ((a.provider_id = 'credential' and a.account_id = ${user.id} and a.password <> '')
            or (${inArray(sql`a.provider_id`, other)} and case when a.provider_id = 'github'
              then a.account_id ~ '^[1-9][0-9]{0,19}$'
              else length(a.account_id) between 1 and 255 and a.account_id !~ '[[:cntrl:]]' end)))
      )::int`,
    })
    .from(account)
    .innerJoin(user, eq(user.id, account.userId))
    .where(eq(account.providerId, c.providerId));
  const [devices] = await db
    .select({
      sessions: sql<number>`count(*) filter (where ${loginSource.method} = ${id})::int`,
      unknown: sql<number>`count(*) filter (where ${loginSource.sessionId} is null)::int`,
    })
    .from(session)
    .leftJoin(loginSource, eq(loginSource.sessionId, session.id))
    .where(gt(session.expiresAt, new Date()));
  if (!owners || !devices) throw new Error("Connection impact unavailable");
  return { ...owners, ...devices };
}

async function revokeSource(tx: Tx, id: string) {
  const affected = tx
    .select({ id: loginSource.sessionId })
    .from(loginSource)
    .where(eq(loginSource.method, id));
  // Both token foreign keys are SET NULL on deletion. The existing session
  // trigger retires pending grants and enqueues active admission notices.
  const revoked = new Date();
  for (const token of [oauthAccessToken, oauthRefreshToken])
    await tx
      .update(token)
      .set({ revoked })
      .where(and(inArray(token.sessionId, affected), isNull(token.revoked)));
  await tx.delete(session).where(inArray(session.id, affected));
  const [remaining] = await affected.limit(1);
  if (remaining) throw new Error("Incomplete connection revocation");
}

export async function writeConnectionPolicy(
  tx: Tx,
  settings: Settings,
  policy: ConnectionPolicy,
  emergency = false,
): Promise<ConnectionPolicy | "version_conflict" | "invalid_policy" | "would_orphan"> {
  const { id, enabled, clients, disabledClients, version } = policy;
  const c = connections(settings).find((item) => item.id === id);
  if (!c || !externalId(id) || (enabled && (emergency || !ready(c)))) return "invalid_policy";
  await tx.execute(sql`select pg_advisory_xact_lock(417740604)`);
  const current = await stored(tx, id);
  if ((current?.version ?? 1) !== version) return "version_conflict";
  const ids = new Set([...(clients ?? []), ...disabledClients]);
  if (ids.size) {
    const known = await tx
      .select({ id: clientPolicy.clientId })
      .from(clientPolicy)
      .where(inArray(clientPolicy.clientId, [...ids]))
      .for("share");
    if (known.length !== ids.size) return "invalid_policy";
  }
  if (!enabled && !emergency && (await connectionImpact(tx, settings, id)).orphans)
    return "would_orphan";
  const fingerprint = configuration(c);
  const generation =
    !enabled || (current && current.configuration !== fingerprint)
      ? version + 1
      : (current?.generation ?? 1);
  const values = {
    enabled,
    clients,
    disabledClients,
    version: version + 1,
    emergency,
    generation,
    configuration: fingerprint,
  };
  await tx
    .insert(connectionPolicy)
    .values({ id, ...values })
    .onConflictDoUpdate({ target: connectionPolicy.id, set: values });
  if (emergency) await revokeSource(tx, id);
  return policyFor(c, { id, ...values });
}
