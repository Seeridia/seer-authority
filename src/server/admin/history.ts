import {
  and,
  count,
  desc,
  eq,
  getTableColumns,
  gte,
  ilike,
  inArray,
  lt,
  ne,
  or,
  sql,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { oauthClient, user } from "../db/auth-schema";
import { auditEvent, directoryGroup, operation, outbox } from "../db/schema";
import type { ManagementContext as Acting } from "../management/context";
import { fault, result } from "./audit";

export const ref = z.string().regex(/^[\w-]{1,128}$/);
export const pagination = z.strictObject({
  limit: z.coerce.number().int().positive().max(100).default(25),
  cursor: ref.optional(),
});
export const searchText = z.string().trim().max(80).optional();
export const contains = (q: string) => `%${q.replace(/[\\%_]/g, "\\$&")}%`;
export function page<T extends { id: string }>(rows: T[], limit: number, total: number) {
  return result(200, {
    items: rows.slice(0, limit),
    nextCursor: rows.length > limit ? rows[limit - 1]?.id : null,
    total,
  });
}

// A regular session step-up is not another login. Only count direct console
// authentication alongside real center logins, never ordinary API denials.
export const loginEvent = sql`(${auditEvent.action}='login' or
    (${auditEvent.action}='admin.session' and ${auditEvent.resource}='console'))`;

const auditFilter = pagination.extend({
  q: searchText,
  actor: ref.optional(),
  target: ref.optional(),
  operationId: ref.optional(),
  requestId: ref.optional(),
  action: z
    .string()
    .regex(/^[a-z.-]{1,64}$/)
    .optional(),
  decision: z.enum(["allowed", "denied", "pending", "failed"]).optional(),
  since: z.iso.datetime().optional(),
  until: z.iso.datetime().optional(),
});
const actorUser = alias(user, "actor_user");
const targetUser = alias(user, "target_user");
const resourceGroup = alias(directoryGroup, "resource_group");
// Creation is audited against the application key before the client ID exists.
// Only resolve that specific registration, never every event for the same key.
const registeredId = sql<string>`case when ${operation.action}='client.create'
  then ${operation.result}->>'clientId' end`;
function events(tx: Tx) {
  return tx
    .select({
      ...getTableColumns(auditEvent),
      actorName: actorUser.name,
      targetName: sql<
        string | null
      >`coalesce(${oauthClient.name},${directoryGroup.name},${targetUser.name})`,
      resourceName: resourceGroup.name,
    })
    .from(auditEvent)
    .leftJoin(operation, eq(operation.id, auditEvent.operationId))
    .leftJoin(actorUser, eq(actorUser.id, auditEvent.actor))
    .leftJoin(targetUser, eq(targetUser.id, auditEvent.target))
    .leftJoin(
      oauthClient,
      eq(oauthClient.clientId, sql`coalesce(${registeredId}, ${auditEvent.target})`),
    )
    .leftJoin(
      directoryGroup,
      and(
        eq(directoryGroup.key, auditEvent.target),
        inArray(auditEvent.action, ["group.create", "group.rename"]),
      ),
    )
    .leftJoin(
      resourceGroup,
      and(
        eq(resourceGroup.key, auditEvent.resource),
        inArray(auditEvent.action, ["member.add", "member.remove", "member.expiry"]),
      ),
    );
}
export function recentAccess(tx: Tx) {
  return events(tx)
    .where(eq(auditEvent.action, "app.access"))
    .orderBy(desc(auditEvent.at), desc(auditEvent.id))
    .limit(5);
}
export function recentEvents(tx: Tx) {
  return events(tx).orderBy(desc(auditEvent.at), desc(auditEvent.id)).limit(8);
}
export async function auditHistory({ tx, requestId }: Acting, input: unknown) {
  const invalid = () => fault(400, "invalid_query", requestId);
  const parsed = auditFilter.safeParse(input);
  if (!parsed.success) return invalid();
  const { cursor, limit, actor, target, decision, action, since, until, q, operationId } =
    parsed.data;
  if (since && until && Date.parse(since) >= Date.parse(until)) return invalid();
  if (cursor && !(await tx.$count(auditEvent, eq(auditEvent.id, cursor)))) return invalid();
  const term = q ? contains(q) : undefined;
  const filter = and(
    parsed.data.requestId ? eq(auditEvent.requestId, parsed.data.requestId) : undefined,
    actor ? eq(auditEvent.actor, actor) : undefined,
    target ? or(eq(auditEvent.target, target), eq(registeredId, target)) : undefined,
    operationId ? eq(auditEvent.operationId, operationId) : undefined,
    decision ? eq(auditEvent.decision, decision) : undefined,
    action === "login" ? loginEvent : action ? eq(auditEvent.action, action) : undefined,
    since ? gte(auditEvent.at, new Date(since)) : undefined,
    until ? lt(auditEvent.at, new Date(until)) : undefined,
    term
      ? or(
          ilike(auditEvent.requestId, term),
          ilike(auditEvent.actor, term),
          ilike(auditEvent.target, term),
          ilike(actorUser.name, term),
          ilike(actorUser.username, term),
          ilike(targetUser.name, term),
          ilike(targetUser.username, term),
          ilike(oauthClient.name, term),
          ilike(oauthClient.clientId, term),
          ilike(directoryGroup.name, term),
          ilike(resourceGroup.name, term),
        )
      : undefined,
  );
  const total = await tx.$count(events(tx).where(filter).as("matching_events"));
  const rows = await events(tx)
    .where(
      and(
        filter,
        // Keep the exact database timestamp including sub-millisecond precision.
        cursor
          ? sql`(${auditEvent.at},${auditEvent.id}) < (select at,id from audit_event where id=${cursor})`
          : undefined,
      ),
    )
    .orderBy(desc(auditEvent.at), desc(auditEvent.id))
    .limit(limit + 1);
  return page(rows, limit, total);
}

const operationsFilter = pagination.extend({
  state: z.enum(["pending", "done", "failed", "unknown"]).optional(),
});
const metrics = {
  total: count(),
  confirmed: sql<number>`count(*) filter (where ${outbox.state}='sent')::int`,
  failed: sql<number>`count(*) filter (where ${outbox.state}='failed')::int`,
  pending: sql<number>`count(*) filter (where ${outbox.state} in ('ready','leased'))::int`,
};
const fields = {
  id: operation.id,
  state: operation.state,
  action: operation.action,
  target: operation.target,
  createdAt: operation.createdAt,
};
export async function operations({ tx, requestId, userId }: Acting, input: unknown, id?: string) {
  const invalid = () => fault(400, "invalid_query", requestId);
  const parsed = operationsFilter.safeParse(input);
  if (!parsed.success) return invalid();
  const { cursor, limit, state } = parsed.data;
  // The audit trail is shared. Operation receipts and cursors are owner-only.
  const filter = and(
    eq(operation.userId, userId),
    state ? eq(operation.state, state) : ne(operation.state, "challenge"),
    id ? eq(operation.id, id) : undefined,
  );
  if (cursor && !(await tx.$count(operation, and(filter, eq(operation.id, cursor)))))
    return invalid();
  const rows = await tx
    .select(fields)
    .from(operation)
    .where(
      and(
        filter,
        cursor
          ? sql`(${operation.createdAt},${operation.id}) < (select created_at,id from admin_operation where id=${cursor})`
          : undefined,
      ),
    )
    .orderBy(desc(operation.createdAt), desc(operation.id))
    .limit(limit + 1);
  const notices = rows.length
    ? await tx
        .select({ id: outbox.operationId, ...metrics })
        .from(outbox)
        .where(
          inArray(
            outbox.operationId,
            rows.map((row) => row.id),
          ),
        )
        .groupBy(outbox.operationId)
    : [];
  const counts = new Map(notices.map(({ id, ...rest }) => [id, rest]));
  const items = rows.map((row) => ({
    ...row,
    notifications: counts.get(row.id) ?? {
      total: 0,
      confirmed: 0,
      failed: 0,
      pending: 0,
    },
  }));
  if (id) return items[0] ? result(200, items[0]) : fault(404, "not_found", requestId);
  return page(items, limit, await tx.$count(operation, filter));
}
export async function deliveries(tx: Tx) {
  const since = new Date(Date.now() - 86400_000);
  const [notifications] = await tx.select(metrics).from(outbox).where(gte(outbox.createdAt, since));
  const items = await tx
    .select({
      id: outbox.id,
      clientId: outbox.clientId,
      clientName: oauthClient.name,
      state: outbox.state,
      attempts: outbox.attempts,
      version: outbox.version,
      due: outbox.due,
      createdAt: outbox.createdAt,
      operationId: outbox.operationId,
    })
    .from(outbox)
    .leftJoin(oauthClient, eq(oauthClient.clientId, outbox.clientId))
    .where(eq(outbox.state, "failed"))
    .orderBy(desc(outbox.due), desc(outbox.id))
    .limit(100);
  return result(200, { items, since, notifications });
}
