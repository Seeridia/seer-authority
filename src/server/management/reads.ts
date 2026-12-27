import { and, count, desc, eq, gt, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import { decide, testSchema } from "../../lib/policy";
import { activeMembership, published } from "../access/rules";
import { directory } from "../admin/access";
import { fault, result } from "../admin/audit";
import { auditHistory, contains, pagination, searchText } from "../admin/history";
import { adminRead, groupClients } from "../admin/read";
import { oauthClient, session } from "../db/auth-schema";
import { managementRequest as job } from "../db/management-schema";
import {
  admission,
  clientPolicy,
  directoryGroup,
  membership,
  pending,
  principal,
} from "../db/schema";
import { keyed } from "../identity/common";
import { deviceRef } from "../identity/devices";
import { deviceLabel } from "../identity/portal-events";
import { readVerificationSettings } from "../identity/verification-settings";
import type { Access } from "./context";
import { selection, suite } from "./policies";
import type { Route } from "./routes";
import { sessionCursor } from "./session-cursor";

const searchable = pagination.extend({ q: searchText });
const simulation = testSchema.pick({
  clientId: true,
  userId: true,
  proof: true,
  network: true,
});
const segment = (ctx: Access, path: string, params?: unknown) =>
  adminRead({ ...ctx, req: new Request(ctx.app.settings.origin) }, path, params);

export async function read(ctx: Access, route: Route, path: string, body: unknown) {
  const { tx, req, requestId, token } = ctx;
  const query = new URL(req.url).searchParams;
  const params = Object.fromEntries(query);
  const invalid = () => fault(400, "invalid_query", requestId);
  const missing = () => fault(404, "not_found", requestId);
  const [, id] = path.split("/");
  if ((!route.list && query.size) || new Set(query.keys()).size !== query.size) return invalid();
  if (req.method === "GET" && body !== undefined) return fault(400, "invalid_request", requestId);
  switch (route.id) {
    case "getIdentity":
    case "getPermissions":
      return result(200, {
        id: ctx.userId,
        name: ctx.name,
        tokenId: token.id,
        scopes: token.scopes,
        apps: token.apps,
        mode: token.mode,
        expiresAt: token.expiresAt,
        ...(route.id === "getPermissions"
          ? {
              restrictions: {
                privateNetwork: true,
                networks: token.networks,
                alwaysConfirm: ["apps:rotate", "users:roles", "settings:write"],
              },
            }
          : {}),
      });
    case "listApps": {
      const parsed = searchable.safeParse(params);
      if (!parsed.success) return invalid();
      const { limit, cursor, q } = parsed.data;
      const filters = and(
        token.apps ? inArray(clientPolicy.clientId, token.apps) : undefined,
        q
          ? or(
              ilike(oauthClient.name, contains(q)),
              ilike(clientPolicy.application, contains(q)),
              ilike(clientPolicy.clientId, contains(q)),
            )
          : undefined,
        cursor ? gt(clientPolicy.clientId, cursor) : undefined,
      );
      const rows = await tx
        .select({
          id: clientPolicy.clientId,
          name: oauthClient.name,
          enabled: clientPolicy.enabled,
          version: clientPolicy.revision,
          application: clientPolicy.application,
        })
        .from(clientPolicy)
        .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
        .where(filters)
        .orderBy(clientPolicy.clientId)
        .limit(limit + 1);
      return result(200, {
        items: rows.slice(0, limit).map((r) => ({ ...r, name: r.name || r.application || r.id })),
        nextCursor: rows.length > limit ? rows[limit - 1]?.id : null,
      });
    }
    case "listAppSessions": {
      const parsed = pagination.safeParse(params);
      if (!parsed.success) return invalid();
      if (!id || !(await tx.$count(clientPolicy, eq(clientPolicy.clientId, id)))) return missing();
      const { cursor, limit } = parsed.data;
      const { secret } = ctx.app.settings;
      const pager = sessionCursor(secret, path);
      const after = cursor ? await pager.decode(cursor) : undefined;
      if (cursor && !after) return invalid();
      const rows = await tx
        .select({
          internal: pending.id,
          userId: principal.userId,
          version: principal.version,
          at: admission.startedAt,
          until: admission.expiresAt,
          proof: pending.verifiedAt,
        })
        .from(pending)
        .innerJoin(admission, eq(admission.transactionId, pending.id))
        .innerJoin(principal, eq(pending.userId, principal.userId))
        .where(
          and(
            eq(pending.clientId, id),
            eq(pending.state, "admitted"),
            isNull(admission.releasedAt),
            gt(admission.expiresAt, new Date()),
            after ? gt(pending.id, after) : undefined,
          ),
        )
        .orderBy(pending.id)
        .limit(limit + 1);
      const items = rows.slice(0, limit).map(({ internal, proof, ...item }) => ({
        ...item,
        id: keyed(secret, `app-session.${internal}`),
        verified: !!proof,
      }));
      const last = rows.length > limit ? rows[limit - 1] : undefined;
      return result(200, {
        items,
        nextCursor: last ? await pager.encode(last.internal) : null,
      });
    }
    case "getApp": {
      const response = await segment(ctx, "clients/" + id);
      if (!response.ok) return response;
      const item = await response.json();
      return result(
        200,
        Object.fromEntries(
          [
            "id",
            "name",
            "enabled",
            "version",
            "application",
            "environment",
            "listed",
            "redirectUris",
            "scopes",
            "group",
            "private",
            "purpose",
            "delivery",
          ]
            .filter((k) => k in item)
            .map((k) => [k, item[k]]),
        ),
      );
    }
    case "listUsers":
      return segment(ctx, "users", params);
    case "getUser":
      return segment(ctx, path);
    case "listMembers": {
      const parsed = pagination.safeParse(params);
      if (!parsed.success) return invalid();
      if (!id || !(await tx.$count(directoryGroup, eq(directoryGroup.key, id)))) return missing();
      return segment(ctx, "users", { ...parsed.data, group: id });
    }
    case "getGroup":
    case "listGroups": {
      const parsed = searchable.safeParse(params);
      if (!parsed.success) return invalid();
      const { limit, cursor, q } = parsed.data;
      const term = q ? contains(q) : undefined;
      const filter = id
        ? eq(directoryGroup.key, id)
        : term
          ? or(ilike(directoryGroup.key, term), ilike(directoryGroup.name, term))
          : undefined;
      const page = tx
        .select({
          key: directoryGroup.key,
          name: directoryGroup.name,
          version: directoryGroup.version,
        })
        .from(directoryGroup)
        .where(and(filter, cursor ? gt(directoryGroup.key, cursor) : undefined))
        .orderBy(directoryGroup.key)
        .limit(limit + 1)
        .as("group_page");
      // Count all matches in the same snapshot, including when the cursor is past the last match.
      const matches = tx
        .select({ total: count().as("total") })
        .from(directoryGroup)
        .where(filter)
        .as("matching_groups");
      const rows = await tx
        .select({
          total: matches.total,
          group: { key: page.key, name: page.name, version: page.version },
          members: count(membership.userId),
        })
        .from(matches)
        .leftJoin(page, sql`true`)
        .leftJoin(membership, and(eq(membership.group, page.key), activeMembership))
        .groupBy(matches.total, page.key, page.name, page.version)
        .orderBy(page.key);
      const groups = rows.flatMap(({ group, members }) => (group ? [{ ...group, members }] : []));
      const visible = groups.slice(0, limit);
      const clients = await groupClients(
        tx,
        visible.map((row) => row.key),
      );
      const items = visible.map((row) => ({
        ...row,
        clients: clients(row.key),
      }));
      if (id) return items[0] ? result(200, items[0]) : missing();
      return result(200, {
        items,
        total: rows[0]?.total ?? 0,
        nextCursor: groups.length > limit ? items.at(-1)?.key : null,
      });
    }
    case "listSessions": {
      const parsed = pagination.safeParse(params);
      if (!parsed.success) return invalid();
      if (!id) return missing();
      const { cursor, limit } = parsed.data;
      const { secret } = ctx.app.settings;
      const pager = sessionCursor(secret, path);
      const after = cursor ? (await pager.decode(cursor))?.match(/^(-?\d+(?:\.\d+)?):(.+)$/) : null;
      if (cursor && !after) return invalid();
      // Keep PostgreSQL's microseconds for the boundary. JS Date only retains milliseconds.
      const epoch = sql<string>`extract(epoch from ${session.createdAt})`;
      const active = and(eq(session.userId, id), gt(session.expiresAt, new Date()));
      // Read the version, full active count and page in one snapshot, even for an empty page.
      const rows = await tx
        .select({
          version: principal.version,
          total: tx.$count(session, active),
          device: {
            internal: session.id,
            agent: session.userAgent,
            createdAt: session.createdAt,
            expiresAt: session.expiresAt,
            epoch,
          },
        })
        .from(principal)
        .leftJoin(
          session,
          and(
            active,
            after
              ? sql`(${epoch}, ${session.id}) < (${after[1]}::numeric, ${after[2]})`
              : undefined,
          ),
        )
        .where(eq(principal.userId, id))
        .orderBy(desc(session.createdAt), desc(session.id))
        .limit(limit + 1);
      const [person] = rows;
      if (!person) return missing();
      const devices = rows.flatMap(({ device }) => device ?? []);
      const last = devices.length > limit ? devices[limit - 1] : undefined;
      return result(200, {
        version: person.version,
        total: person.total,
        items: devices.slice(0, limit).map((row) => ({
          id: deviceRef(secret, row.internal),
          current: ctx.device?.device.id === row.internal,
          label: deviceLabel(row.agent),
          createdAt: row.createdAt.toISOString(),
          expiresAt: row.expiresAt.toISOString(),
        })),
        nextCursor: last ? await pager.encode(`${last.epoch}:${last.internal}`) : null,
      });
    }
    case "getPolicies": {
      const { version, book } = await published(tx);
      return result(200, {
        version,
        book: token.apps ? selection(book, token.apps) : book,
        ...(await suite(ctx)),
      });
    }
    case "simulateAccess":
    case "explainAccess": {
      const parsed = simulation.safeParse(body);
      if (!parsed.success) return fault(400, "invalid_request", requestId);
      const { apps, people } = await directory(ctx);
      const app = apps.find((a) => a.id === parsed.data.clientId);
      const person = people.find((p) => p.id === parsed.data.userId);
      if (!app || !person) return missing();
      const { book, version } = await published(tx);
      return result(200, {
        version,
        ...decide(book, app, person, parsed.data),
      });
    }
    case "listAuditEvents":
      return auditHistory(ctx, params);
    case "getSettings": {
      const { version, platformDefault } = await readVerificationSettings(tx);
      return result(200, {
        version,
        defaultMethod: platformDefault === "OTP" ? "otp" : "securityKey",
        privateNetwork: true,
        allowPermanentTokens: !!ctx.app.settings.allowPermanentTokens,
      });
    }
    case "getOperation": {
      if (!id) return missing();
      const [row] = await tx
        .select()
        .from(job)
        .where(and(eq(job.id, id), eq(job.tokenId, token.id)));
      if (!row || row.tokenVersion !== token.version) return missing();
      return result(200, {
        operationId: row.id,
        state: row.state === "pending" && row.expiresAt <= new Date() ? "expired" : row.state,
        action: row.action,
        target: row.target,
        expiresAt: row.expiresAt,
        result: row.result,
      });
    }
    default:
      return missing();
  }
}
