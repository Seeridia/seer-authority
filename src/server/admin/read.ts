import {
  and,
  count,
  desc,
  eq,
  gt,
  gte,
  ilike,
  inArray,
  isNull,
  lt,
  not,
  or,
  sql,
} from "drizzle-orm";
import { z } from "zod";
import type { CredentialIssue } from "../../lib/management";
import { referencedGroups } from "../../lib/policy";
import { activeMembership, published } from "../access/rules";
import { account, oauthClient, passkey, session, user } from "../db/auth-schema";
import {
  auditEvent,
  authorityAdmin,
  clientPolicy,
  directoryGroup,
  membership,
  operation,
  outbox,
  principal,
} from "../db/schema";
import { githubBound, isPlaceholderEmail } from "../identity/address";
import { listDevices } from "../identity/devices";
import { connections } from "../identity/providers";
import { hasCredential } from "../identity/security";
import type { ManagementContext as Acting } from "../management/context";
import { fault, result } from "./audit";
import { registeredPolicy, registrationLimits, restrictedRegistration } from "./catalog";
import { clientFields, protocolFields, validProtocol } from "./client-record";
import { contactAddress, factorReady } from "./directory";
import {
  auditHistory,
  contains,
  deliveries,
  loginEvent,
  operations,
  page,
  pagination,
  recentAccess,
  recentEvents,
  ref,
  searchText,
} from "./history";

const usersFilter = pagination.extend({
  q: searchText,
  status: z.enum(["active", "disabled"]).optional(),
  group: ref.optional(),
  role: z.enum(["authority_admin", "member"]).optional(),
  mfa: z.enum(["enabled", "disabled"]).optional(),
  sessions: z.enum(["active", "none"]).optional(),
  since: z.iso.datetime().optional(),
});
const lastLogin = sql<string | null>`(select max(${auditEvent.at}) from ${auditEvent}
  where ${auditEvent.actor}=${user.id} and ${loginEvent} and ${auditEvent.decision}='allowed')`;
const person = {
  id: user.id,
  name: user.name,
  username: user.username,
  email: user.email,
  emailVerified: user.emailVerified,
  createdAt: user.createdAt,
  mfa: factorReady,
  version: principal.version,
  disabled: principal.disabled,
  admin: sql<boolean>`${authorityAdmin.userId} is not null`,
  lastLoginAt: lastLogin.mapWith(auditEvent.at),
  groups: sql<
    string[]
  >`array(select ${membership.group} from ${membership} where ${membership.userId}=${user.id} and ${activeMembership} order by ${membership.group})`,
};
const view = <T extends { disabled: boolean; email: string; emailVerified: boolean }>(row: T) => {
  const { disabled, email, emailVerified, ...fields } = row;
  const hidden = isPlaceholderEmail(email);
  return {
    ...fields,
    email: hidden ? null : email,
    emailVerified: !hidden && emailVerified,
    status: disabled ? "disabled" : "active",
  };
};

export async function groupClients(tx: Acting["tx"], keys?: string[]) {
  if (keys?.length === 0) return () => [];
  const { book } = await published(tx);
  const groupsByClient = new Map<string, Set<string>>();
  for (const { clientId } of book.apps) {
    const groups = referencedGroups(book, clientId);
    if (!keys || keys.some((key) => groups.has(key))) groupsByClient.set(clientId, groups);
  }
  const apps = await tx
    .select({
      group: clientPolicy.requiredGroup,
      id: oauthClient.clientId,
      name: oauthClient.name,
      enabled: clientPolicy.enabled,
    })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
    .where(
      keys
        ? or(
            inArray(clientPolicy.requiredGroup, keys),
            inArray(clientPolicy.clientId, [...groupsByClient.keys()]),
          )
        : undefined,
    )
    .orderBy(oauthClient.name);
  return (key: string) =>
    apps.flatMap(({ group, ...app }) =>
      group === key || groupsByClient.get(app.id)?.has(key) ? [app] : [],
    );
}

export async function adminRead(ctx: Acting, path: string, searchBody?: unknown) {
  const { tx, app, requestId, req, userId } = ctx;
  const query = new URL(req.url).searchParams;
  const invalid = () => fault(400, "invalid_query", requestId);
  const missing = () => fault(404, "not_found", requestId);
  if (query.size !== new Set(query.keys()).size || query.has("q")) return invalid();
  const params = Object.fromEntries(query);
  const activeSessions = sql<number>`(select count(*)::integer from ${session}
    where ${session.userId}=${user.id} and ${gt(session.expiresAt, new Date())})`;
  const people = () =>
    tx
      .select({
        ...person,
        activeSessions,
        ...(!("token" in ctx) && ctx.device
          ? {
              expirations: sql`(select jsonb_object_agg(${membership.group},jsonb_build_object('until', ${membership.expiresAt}, 'note', ${membership.expiryNote})) from ${membership} where ${membership.userId}=${user.id} and ${membership.expiresAt} is not null and ${activeMembership})`,
            }
          : {}),
      })
      .from(user)
      .innerJoin(principal, eq(principal.userId, user.id))
      .leftJoin(authorityAdmin, eq(authorityAdmin.userId, user.id));
  if (path === "users") {
    const parsed = usersFilter.safeParse(searchBody ?? params);
    if (!parsed.success) return invalid();
    const { limit, cursor, q, status, group, role, mfa, sessions, since } = parsed.data;
    const search = q ? contains(q) : undefined;
    const filters = and(
      search
        ? or(
            and(contactAddress, ilike(user.email, search)),
            ilike(user.name, search),
            ilike(user.username, search),
          )
        : undefined,
      status ? eq(principal.disabled, status === "disabled") : undefined,
      role
        ? role === "member"
          ? isNull(authorityAdmin.userId)
          : eq(authorityAdmin.userId, user.id)
        : undefined,
      mfa ? (mfa === "enabled" ? factorReady : not(factorReady)) : undefined,
      since ? gte(lastLogin, since) : undefined,
      sessions
        ? sessions === "active"
          ? gt(activeSessions, 0)
          : eq(activeSessions, 0)
        : undefined,
      group
        ? sql`exists(select 1 from ${membership} where ${membership.userId}=${user.id} and ${membership.group}=${group} and ${activeMembership})`
        : undefined,
    );
    const total = await tx.$count(people().where(filters).as("matching_users"));
    const rows = await people()
      .where(and(filters, cursor ? lt(user.id, cursor) : undefined))
      .orderBy(desc(user.id))
      .limit(limit + 1);
    return page(rows.map(view), limit, total);
  }
  if (path === "audit") return auditHistory(ctx, searchBody ?? params);
  if (path === "operations") return operations(ctx, params);
  if (query.size) return invalid();
  if (path === "overview") {
    const updatedAt = new Date();
    const since = new Date(updatedAt.getTime() - 86400_000);
    const failures = await tx.$count(
      auditEvent,
      and(loginEvent, eq(auditEvent.decision, "denied"), gte(auditEvent.at, since)),
    );
    const [missingFactors] = await tx
      .select({ n: count() })
      .from(authorityAdmin)
      .innerJoin(user, eq(user.id, authorityAdmin.userId))
      .where(not(factorReady));
    const failedClients = await tx
      .select({
        clientId: outbox.clientId,
        name: oauthClient.name,
        count: count(),
      })
      .from(outbox)
      .leftJoin(oauthClient, eq(oauthClient.clientId, outbox.clientId))
      .where(eq(outbox.state, "failed"))
      .groupBy(outbox.clientId, oauthClient.name)
      .orderBy(outbox.clientId);
    const unknown = await tx.$count(
      operation,
      and(eq(operation.userId, userId), eq(operation.state, "unknown")),
    );
    const weekStart = new Date(updatedAt.getTime() - 7 * 86400_000);
    const [devices] = await tx
      .select({ users: sql<number>`count(distinct ${session.userId})::int` })
      .from(session)
      .where(gt(session.expiresAt, updatedAt));
    const [denials] = await tx
      .select({
        apps: sql<number>`count(distinct ${auditEvent.target})::int`,
        attempts: count(),
      })
      .from(auditEvent)
      .where(
        and(
          eq(auditEvent.action, "app.access"),
          eq(auditEvent.decision, "denied"),
          gte(auditEvent.at, weekStart),
        ),
      );
    const unconfirmed = await tx.$count(outbox, sql`${outbox.state} <> 'sent'`);
    const inactive = await tx.$count(clientPolicy, eq(clientPolicy.enabled, false));
    const latest = await recentAccess(tx);
    const active = await tx.$count(session, gt(session.expiresAt, updatedAt));
    const users = await tx.$count(principal);
    const enabled = await tx.$count(clientPolicy, eq(clientPolicy.enabled, true));
    const recent = await recentEvents(tx);
    const daily = await tx.execute<{
      day: string;
      allowed: number;
      denied: number;
    }>(sql`
      WITH dates AS (
        SELECT (${updatedAt.toISOString()}::timestamptz AT TIME ZONE 'Asia/Shanghai')::date - i AS d
        FROM generate_series(0, 6) AS i
      )
      SELECT to_char(d, 'YYYY-MM-DD') AS day,
        count(id) FILTER (WHERE decision='allowed')::int AS allowed,
        count(id) FILTER (WHERE decision='denied')::int AS denied
      FROM dates LEFT JOIN audit_event ON ${loginEvent}
        AND at >= d::timestamp AT TIME ZONE 'Asia/Shanghai'
        AND at < (d+1)::timestamp AT TIME ZONE 'Asia/Shanghai'
      GROUP BY d ORDER BY d`);
    return result(200, {
      since,
      updatedAt,
      failures,
      missingMfa: missingFactors?.n ?? 0,
      failed: failedClients.reduce((sum, row) => sum + row.count, 0),
      failedClients,
      unknown,
      active,
      users,
      enabled,
      recent,
      latest,
      weekStart,
      unconfirmed,
      inactive,
      deniedApps: denials?.apps ?? 0,
      denials: denials?.attempts ?? 0,
      activeUsers: devices?.users ?? 0,
      daily: daily.rows,
    });
  }
  if (path === "groups") {
    const items = await tx
      .select({
        key: directoryGroup.key,
        name: directoryGroup.name,
        version: directoryGroup.version,
        members: count(membership.userId),
      })
      .from(directoryGroup)
      .leftJoin(membership, and(eq(membership.group, directoryGroup.key), activeMembership))
      .groupBy(directoryGroup.key)
      .orderBy(directoryGroup.key);
    const clients = await groupClients(tx);
    return result(200, {
      items: items.map((row) => ({ ...row, clients: clients(row.key) })),
    });
  }
  const member = path.match(/^users\/([\w-]{1,128})(\/sessions)?$/);
  if (member?.[1]) {
    const id = member[1];
    const [person] = await people().where(eq(user.id, id));
    if (!person) return missing();
    if (member[2])
      return result(200, {
        items: await listDevices(tx, app.settings.secret, id, ctx.device?.device.id ?? ""),
        version: person.version,
      });
    // Credential enrollment details are only needed by the interactive console.
    if (!ctx.device) return result(200, view(person));
    const linked = await tx
      .select({ provider: account.providerId })
      .from(account)
      .where(eq(account.userId, id));
    const labels = connections(app.settings)
      .filter(
        (c) =>
          c.adapter !== "qq" && c.providerId && linked.some((a) => a.provider === c.providerId),
      )
      .map((c) => c.label);
    return result(200, {
      ...view(person),
      hasPassword: await hasCredential(tx, id),
      github: await githubBound(tx, id),
      connections: labels,
      passkeys: await tx.$count(passkey, eq(passkey.userId, id)),
    });
  }
  const client = path.match(/^clients(?:\/([\w-]{1,128}))?$/);
  if (client) {
    const id = client[1];
    const consoleRequest = !("token" in ctx) && !!ctx.device;
    const restricted = consoleRequest && restrictedRegistration();
    // Read the operation, deadline and approval from the same pending hand-off.
    // Only the delivery job may verify and activate the credentials.
    const target = sql<string>`${operation.result}->>'clientId'`;
    const pending = tx
      .selectDistinctOn([target], {
        client: target.as("client"),
        id: operation.id,
        state: operation.state,
        action: operation.action,
        target: operation.target,
        role: operation.approvalRole,
        expiresAt: operation.expiresAt,
        revision: sql<number | null>`${operation.result}->'version'`.as("approved_revision"),
        authorized: sql<boolean>`${authorityAdmin.revision} = ${operation.approvalRole}
        and ${principal.securityVersion} = coalesce(${operation.approvalSecurity}, -1)
        and not ${principal.disabled}`.as("authorized"),
      })
      .from(operation)
      .leftJoin(authorityAdmin, eq(authorityAdmin.userId, operation.userId))
      .leftJoin(principal, eq(principal.userId, operation.userId))
      .where(
        and(
          inArray(operation.state, ["pending", "unknown"]),
          inArray(operation.action, ["client.create", "client.rotate"]),
        ),
      )
      .orderBy(target, desc(operation.createdAt))
      .as("handoff");
    const rows = await tx
      .select({
        ...clientFields,
        ...(consoleRequest && {
          iconPixels: clientPolicy.iconPixels,
          // Failed operations are pruned. Only an explicit terminal audit event proves abandonment.
          abandoned: sql<boolean | null>`(select decision='failed' and reason='delivery_abandoned'
            from audit_event where ${clientPolicy.delivery}='external'
              and target=${clientPolicy.clientId} and action='client.delivery'
            order by at desc limit 1)`,
        }),
        protocol: protocolFields,
        operationId: pending.id,
        approval: {
          action: pending.action,
          target: pending.target,
          role: pending.role,
          expiresAt: pending.expiresAt,
          revision: pending.revision,
          authorized: pending.authorized,
        },
        requiresReadback: sql<boolean>`coalesce(${pending.state}='unknown',false)`,
        lastDeliveryAt: sql<
          string | null
        >`(select max(at) from audit_event where target=${clientPolicy.clientId} and action='client.delivery' and decision='allowed' and reason='confirmed')`.mapWith(
          auditEvent.at,
        ),
        lastRotationAt: sql<
          string | null
        >`(select max(d.at) from audit_event d where d.target=${clientPolicy.clientId} and d.action='client.delivery' and d.decision='allowed' and d.reason='confirmed'
            and exists(select 1 from audit_event r where r.target=d.target and r.action='client.rotate' and r.operation_id=d.operation_id))`.mapWith(
          auditEvent.at,
        ),
      })
      .from(clientPolicy)
      .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
      .leftJoin(pending, eq(pending.client, clientPolicy.clientId))
      .where(id ? eq(clientPolicy.clientId, id) : undefined)
      .orderBy(oauthClient.name);
    const policies = app.settings.catalog ?? {};
    const { book } = await published(tx);
    const now = new Date();
    const items = rows.map((row) => {
      const policy = registeredPolicy(policies, row);
      const { registration, protocol, approval, abandoned, ...fields } = row;
      let credentialIssue: CredentialIssue | undefined;
      if (approval) {
        if (!approval.role || approval.expiresAt <= now) credentialIssue = "approval_expired";
        else if (
          !approval.authorized ||
          row.delivery !== "pending" ||
          approval.revision !== row.version ||
          approval.target !== (approval.action === "client.create" ? row.application : row.id)
        )
          credentialIssue = "approval_changed";
        else if (restricted && !policy) credentialIssue = "registration_changed";
      } else if (abandoned) credentialIssue = "delivery_abandoned";
      else if (row.purpose === "admin" && row.delivery === "ready" && !protocol.binding)
        credentialIssue = "service_unavailable";
      return {
        ...fields,
        ...(consoleRequest && { approvalExpiresAt: approval?.expiresAt, credentialIssue }),
        managed: registration !== null,
        configured: !!policy,
        canEnable: !!(
          policy &&
          row.name &&
          row.delivery === "ready" &&
          validProtocol({ ...fields, ...protocol })
        ),
        requiresMfa:
          row.purpose !== "reader" || book.apps.some((a) => a.clientId === row.id && a.mfa),
        listed: policy?.listed ?? false,
      };
    });
    if (id) return items[0] ? result(200, items[0]) : missing();
    return result(200, {
      items,
      issuer: `${app.settings.origin}/api/auth`,
      ...(restricted && { registrationLimits }),
      catalog: Object.entries(policies).map(([application, config]) => ({
        application,
        ...config,
      })),
    });
  }
  if (path === "deliveries") return deliveries(tx);
  const op = path.match(/^operations\/([\w-]{1,128})$/)?.[1];
  if (op) return operations(ctx, params, op);
  return missing();
}
