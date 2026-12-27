import { randomUUID } from "node:crypto";
import { and, desc, eq, gt, inArray } from "drizzle-orm";
import { z } from "zod";
import { sameAccess, type TokenView } from "../../lib/management";
import { fault, result } from "../admin/audit";
import { command, match, type Plan } from "../admin/commands";
import type { Acting } from "../admin/session";
import { oauthClient } from "../db/auth-schema";
import { managementRequest as job, personalToken as token } from "../db/management-schema";
import { auditEvent, clientPolicy, operation } from "../db/schema";
import { keyed } from "../identity/common";
import type { Token } from "./context";
import { configSchema, issue, state } from "./credentials";
import { approval } from "./writes";

const create = z.strictObject({ config: configSchema, expiresAt: z.iso.datetime().nullable() });
const rotate = z.strictObject({ overlapHours: z.union([z.literal(0), z.literal(24)]) });
const day = 86400000;
function view(t: Token, ctx: Acting, pending = 0): TokenView {
  const {
    id,
    name,
    editVersion: version,
    mode,
    suffix,
    scopes,
    apps,
    networks,
    createdAt,
    expiresAt,
    lastUsedAt,
    previousUntil,
  } = t;
  return {
    id,
    name,
    version,
    mode,
    suffix,
    scopes,
    apps,
    networks,
    createdAt: createdAt.toISOString(),
    expiresAt: expiresAt?.toISOString() ?? null,
    lastUsedAt: lastUsedAt?.toISOString() ?? null,
    previousUntil: previousUntil && previousUntil > new Date() ? previousUntil.toISOString() : null,
    pending,
    status:
      !expiresAt && !ctx.app.settings.allowPermanentTokens && t.state !== "revoked"
        ? "invalid"
        : state(t, ctx.role, ctx.device.p.securityVersion),
  };
}
async function list(ctx: Acting, id?: string) {
  const { tx, userId, requestId, app } = ctx;
  const apps = await tx
    .select({ id: clientPolicy.clientId, name: oauthClient.name })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
    .orderBy(oauthClient.name);
  const rows = await tx
    .select()
    .from(token)
    .where(eq(token.userId, userId))
    .orderBy(desc(token.createdAt));
  const allowed = rows.filter((r) => view(r, ctx).status === "active");
  const pending = allowed.length
    ? await tx
        .select({
          id: job.id,
          tokenId: job.tokenId,
          tokenVersion: job.tokenVersion,
          method: job.method,
          path: job.path,
          action: job.action,
          target: job.target,
          version: job.version,
          body: job.body,
          expiresAt: job.expiresAt,
          source: job.source,
          inputHash: job.inputHash,
        })
        .from(job)
        .where(
          and(
            inArray(
              job.tokenId,
              allowed.map((r) => r.id),
            ),
            eq(job.state, "pending"),
            gt(job.expiresAt, new Date()),
          ),
        )
        .orderBy(desc(job.createdAt))
    : [];
  const approvals = (t: Token) =>
    pending.filter((x) => x.tokenId === t.id && x.tokenVersion === t.version);
  const data = {
    items: rows.map((t) => view(t, ctx, approvals(t).length)),
    apps: apps.map((a) => ({ ...a, name: a.name || a.id })),
    allowPermanent: !!app.settings.allowPermanentTokens,
    allowNetworks: !!app.settings.trustClientIp,
  };
  if (!id) return result(200, data);
  const selected = rows.find((t) => t.id === id);
  if (!selected) return fault(404, "not_found", requestId);
  const recent = await tx
    .select({
      id: auditEvent.id,
      at: auditEvent.at,
      action: auditEvent.action,
      target: auditEvent.target,
      decision: auditEvent.decision,
      reason: auditEvent.reason,
      source: auditEvent.source,
    })
    .from(auditEvent)
    .where(and(eq(auditEvent.tokenId, id), gt(auditEvent.at, new Date(Date.now() - 7 * day))))
    .orderBy(desc(auditEvent.at))
    .limit(50);
  return result(200, {
    ...data,
    token: view(selected, ctx, approvals(selected).length),
    approvals: approvals(selected),
    recent,
  });
}
async function validApps(ctx: Acting, apps: string[] | null) {
  return (
    apps === null ||
    (await ctx.tx.$count(clientPolicy, inArray(clientPolicy.clientId, apps))) === apps.length
  );
}
async function change(
  ctx: Acting,
  id: string | undefined,
  action: string | undefined,
  body: unknown,
): Promise<Plan | Response> {
  const { tx, app, req, userId, requestId } = ctx;
  const missing = () => fault(404, "not_found", requestId);
  const bad = () => fault(400, "invalid_request", requestId);
  if (!id) {
    if (req.method !== "POST") return missing();
    const parsed = create.safeParse(body);
    if (!parsed.success) return bad();
    const { config, expiresAt } = parsed.data;
    const date = expiresAt ? new Date(expiresAt) : null;
    if (
      date
        ? date.getTime() <= Date.now() || date.getTime() > Date.now() + 366 * day
        : !app.settings.allowPermanentTokens
    )
      return bad();
    if (config.networks.length && !app.settings.trustClientIp) return bad();
    if (!(await validApps(ctx, config.apps))) return bad();
    // The stable target is the owner, never a fresh random ID generated during challenge preparation.
    return {
      action: "token.create",
      target: userId,
      requireNewCode: true,
      perform: async () => {
        const { secret, ...fields } = issue(app.settings.secret);
        const [row] = await tx
          .insert(token)
          .values({
            ...fields,
            ...config,
            id: randomUUID(),
            userId,
            expiresAt: date,
            roleRevision: ctx.role,
            securityVersion: ctx.device.p.securityVersion,
          })
          .returning();
        if (!row) throw new Error("Token insert failed");
        return { status: 201, data: { token: view(row, ctx) }, reveal: secret };
      },
    };
  }
  const where = and(eq(token.id, id), eq(token.userId, userId));
  const [t] = await tx.select().from(token).where(where).for("update");
  if (!t) return missing();
  const status = view(t, ctx).status;
  if (status === "revoked" || (action !== "revoke" && status !== "active" && status !== "paused"))
    return fault(409, "inactive_token", requestId);
  const update = async (patch: Partial<typeof token.$inferInsert>, reveal?: string) => {
    const [row] = await tx
      .update(token)
      .set({ ...patch, editVersion: t.editVersion + 1, version: t.version + 1 })
      .where(where)
      .returning();
    if (!row) throw new Error("Token update failed");
    await tx
      .update(job)
      .set({ state: "denied", body: null })
      .where(and(eq(job.tokenId, id), eq(job.state, "pending")));
    return { status: 200, data: { token: view(row, ctx) }, reveal };
  };
  const plan = {
    action: "token." + (action ?? "edit"),
    target: id,
    version: t.editVersion,
    requireNewCode: true,
  };
  if (!action && req.method === "PATCH") {
    const parsed = configSchema.safeParse(body);
    if (!parsed.success || !(await validApps(ctx, parsed.data.apps))) return bad();
    if (parsed.data.networks.length && !app.settings.trustClientIp) return bad();
    if (sameAccess(t, parsed.data)) {
      if (t.name === parsed.data.name && match(req) === t.editVersion) {
        // Reordering equivalent scopes or sources does not require a challenge.
        return result(200, { token: view(t, ctx) });
      }
      return {
        ...plan,
        perform: async () => {
          const [renamed] = await tx
            .update(token)
            .set({ name: parsed.data.name, editVersion: t.editVersion + 1 })
            .where(where)
            .returning();
          if (!renamed) throw new Error("Token rename failed");
          return { status: 200, data: { token: view(renamed, ctx) } };
        },
      };
    }
    return { ...plan, perform: () => update(parsed.data) };
  }
  if (req.method !== "POST") return missing();
  if (action === "rotate" && status === "active") {
    const parsed = rotate.safeParse(body);
    if (!parsed.success) return bad();
    return {
      ...plan,
      perform: () => {
        const { secret, ...fields } = issue(app.settings.secret);
        const until =
          parsed.data.overlapHours === 24
            ? new Date(Math.min(Date.now() + day, t.expiresAt?.getTime() ?? Infinity))
            : null;
        return update(
          { ...fields, previousDigest: until ? t.digest : null, previousUntil: until },
          secret,
        );
      },
    };
  }
  if (body !== undefined) return bad();
  if (action === "pause" && status === "active")
    return { ...plan, perform: () => update({ state: "paused" }) };
  if (action === "resume" && status === "paused")
    return { ...plan, perform: () => update({ state: "active" }) };
  if (action === "revoke")
    return {
      ...plan,
      perform: () =>
        update({ state: "revoked", digest: null, previousDigest: null, previousUntil: null }),
    };
  return fault(409, "inactive_token", requestId);
}
// A dropped response is not permission to issue another credential. Only
// return the receipt tied to this user's original admin session and request.
async function receipt({ tx, app, userId, session, req, requestId }: Acting) {
  const key = req.headers.get("idempotency-key");
  if (!key || !/^[-\w]{16,128}$/.test(key)) return fault(400, "invalid_key", requestId);
  const [row] = await tx
    .select({
      action: operation.action,
      state: operation.state,
      id: operation.id,
      result: operation.result,
    })
    .from(operation)
    .where(
      and(
        eq(operation.userId, userId),
        eq(operation.scope, session.id),
        eq(operation.keyHash, keyed(app.settings.secret, "command." + key)),
      ),
    );
  if (
    !row ||
    (!row.action.startsWith("token.") && !row.action.startsWith("management.")) ||
    row.state !== "done"
  )
    return result(200, { confirmed: false });
  const item = row.result?.token;
  const tokenId =
    item && typeof item === "object" && "id" in item && typeof item.id === "string"
      ? item.id
      : undefined;
  return result(200, { confirmed: true, action: row.action, operationId: row.id, tokenId });
}
export function tokenConsole(ctx: Acting, path: string, body: unknown) {
  const url = new URL(ctx.req.url);
  if (url.search) return fault(400, "invalid_query", ctx.requestId);
  if (path === "tokens/receipt" && ctx.req.method === "GET" && !body) return receipt(ctx);
  const review = path.match(/^tokens\/approvals\/([a-f0-9-]{36})\/(approve|deny)$/);
  if (review?.[1] && ctx.req.method === "POST") {
    const id = review[1];
    return command(ctx, body, () => approval(ctx, id, review[2] === "approve", body));
  }
  const match = path.match(/^tokens(?:\/([a-f0-9-]{36})(?:\/(pause|resume|revoke|rotate))?)?$/);
  if (!match) return fault(404, "not_found", ctx.requestId);
  if (ctx.req.method === "GET" && !match[2] && !body) return list(ctx, match[1]);
  return command(ctx, body, () => change(ctx, match[1], match[2], body));
}
