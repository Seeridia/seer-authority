import { randomUUID } from "node:crypto";
import { and, eq, gt, sql } from "drizzle-orm";
import { z } from "zod";
import { fault, record, result } from "../admin/audit";
import { canonical, match, type Plan } from "../admin/commands";
import type { Acting } from "../admin/session";
import { managementRequest as job, personalToken } from "../db/management-schema";
import { operation } from "../db/schema";
import { keyed } from "../identity/common";
import type { Access } from "./context";
import { state } from "./credentials";
import { prepare } from "./plans";
import { authorized, endpoint, type Route } from "./routes";

type RequestRow = typeof job.$inferSelect;
const pendingMs = 10 * 60_000;
function fingerprint(ctx: Access, path: string, body: unknown, version: number | undefined) {
  return keyed(
    ctx.app.settings.secret,
    JSON.stringify([
      "management",
      ctx.userId,
      ctx.token.id,
      ctx.token.version,
      ctx.req.method,
      path,
      version,
      canonical(body ?? null),
    ]),
  );
}
function pending(row: RequestRow, requestId: string) {
  return result(202, {
    state: "pending",
    operationId: row.id,
    requestId,
    expiresAt: row.expiresAt,
  });
}
function requiresConfirmation(ctx: Access, route: Route) {
  return (
    ctx.token.mode !== "automatic" ||
    route.id === "updateRole" ||
    route.id === "updateSettings" ||
    route.id === "rotateAppSecret"
  );
}
// The caller holds the same management advisory lock as the interactive console.
async function apply(ctx: Access, row: RequestRow, plan: Plan) {
  const { tx, token, userId, requestId } = ctx;
  const { id } = row;
  await tx.execute(sql`select set_config('seer.operation_id', ${id}, true)`);
  const outcome = await plan.perform(id);
  if (
    outcome.reveal ||
    (token.expiresAt && token.expiresAt <= new Date()) ||
    row.expiresAt <= new Date()
  )
    throw new Error("Action expired or not available for automation");
  const data = { ...outcome.data, requestId, operationId: id };
  // Hand-off is deliberately separate. Client credentials never enter the automation response.
  if (outcome.pending)
    await tx.insert(operation).values({
      id,
      userId,
      scope: "token." + token.id,
      keyHash: row.keyHash,
      inputHash: row.inputHash,
      action: plan.action,
      target: plan.target,
      targetVersion: plan.version,
      approvalRole: token.roleRevision,
      approvalSecurity: token.securityVersion,
      state: "pending",
      provedAt: new Date(),
      result: data,
      expiresAt: new Date(Date.now() + 86400_000),
      status: outcome.status,
    });
  const status = outcome.status === 204 ? 200 : outcome.status;
  await tx
    .update(job)
    .set({ state: "done", body: null, status, result: data })
    .where(eq(job.id, id));
  await record(
    tx,
    {
      actor: userId,
      tokenId: token.id,
      source: row.source,
      action: plan.action,
      target: plan.target,
      resource: plan.resource,
      operationId: id,
      decision: outcome.pending ? "pending" : "allowed",
      reason: outcome.pending ? "delivery_required" : (plan.reason ?? "applied"),
    },
    requestId,
  );
  return { status, data };
}
export async function write(
  ctx: Access,
  route: Route,
  path: string,
  body: Record<string, unknown> | undefined,
) {
  const { tx, req, token, app, requestId } = ctx;
  const query = new URL(req.url).searchParams;
  if (query.size && (query.size !== 1 || query.get("preview") !== "true"))
    return fault(400, "invalid_query", requestId);
  const key = req.headers.get("idempotency-key");
  if (!key || !/^[-\w]{16,128}$/.test(key)) return fault(400, "invalid_key", requestId);
  const version = match(req);
  if (route.create ? req.headers.has("if-match") : version === undefined)
    return fault(412, "version_conflict", requestId);
  const keyHash = keyed(app.settings.secret, "management." + token.id + "." + key);
  const inputHash = fingerprint(ctx, path, body, version);
  const [known] = await tx
    .select()
    .from(job)
    .where(and(eq(job.tokenId, token.id), eq(job.keyHash, keyHash)))
    .for("update");
  if (known) {
    if (known.inputHash !== inputHash || query.size)
      return fault(409, "idempotency_conflict", requestId);
    if (known.state === "denied") return fault(403, "approval_denied", requestId);
    if (known.state === "done") {
      if (!known.status || !known.result || known.result.operationId !== known.id)
        return fault(503, "unavailable", requestId);
      return result(known.status, known.result);
    }
    if (known.expiresAt <= new Date()) return fault(409, "approval_expired", requestId);
    return pending(known, requestId);
  }
  const plan = await prepare(ctx, route, path, body);
  if (plan instanceof Response) return plan;
  if (plan.version !== version) return fault(412, "version_conflict", requestId);
  const confirm = requiresConfirmation(ctx, route);
  const { action, target } = plan;
  if (query.size)
    return result(200, {
      preview: true,
      action,
      target,
      version: version ?? null,
      requiresConfirmation: confirm,
    });
  if (
    confirm &&
    (await tx.$count(
      job,
      and(eq(job.tokenId, token.id), eq(job.state, "pending"), gt(job.expiresAt, new Date())),
    )) >= 25
  )
    return fault(429, "too_many_pending", requestId);
  const [row] = await tx
    .insert(job)
    .values({
      id: randomUUID(),
      tokenId: token.id,
      tokenVersion: token.version,
      keyHash,
      inputHash,
      method: req.method,
      path,
      body: confirm ? body : null,
      source: ctx.source,
      action,
      target,
      version,
      state: "pending",
      expiresAt: new Date(Math.min(Date.now() + pendingMs, token.expiresAt?.getTime() ?? Infinity)),
    })
    .returning();
  if (!row) throw new Error("Management request insert failed");
  if (confirm) {
    await record(
      tx,
      {
        action,
        target,
        actor: ctx.userId,
        source: ctx.source,
        tokenId: token.id,
        operationId: row.id,
        decision: "pending",
        reason: "approval_required",
      },
      requestId,
    );
    return pending(row, requestId);
  }
  const done = await apply(ctx, row, plan);
  return result(done.status, done.data);
}
const review = z.strictObject({ inputHash: z.string().regex(/^[\w-]{43}$/) });
export async function approval(
  ctx: Acting,
  id: string,
  approve: boolean,
  body: unknown,
): Promise<Plan | Response> {
  const { tx, userId, requestId, app } = ctx;
  const parsed = review.safeParse(body);
  if (!parsed.success) return fault(400, "invalid_request", requestId);
  const [item] = await tx
    .select({ row: job, token: personalToken })
    .from(job)
    .innerJoin(personalToken, eq(personalToken.id, job.tokenId))
    .where(and(eq(job.id, id), eq(personalToken.userId, userId)))
    .for("update");
  if (!item) return fault(404, "not_found", requestId);
  const { row, token } = item;
  const invalid = () => fault(409, "approval_expired", requestId);
  if (
    row.state !== "pending" ||
    row.expiresAt <= new Date() ||
    token.version !== row.tokenVersion ||
    row.inputHash !== parsed.data.inputHash ||
    state(token, ctx.role, ctx.device.p.securityVersion) !== "active" ||
    (!token.expiresAt && !app.settings.allowPermanentTokens)
  )
    return invalid();
  if (!approve)
    return {
      action: "management.deny",
      target: id,
      requireNewCode: true,
      perform: async () => {
        await tx.update(job).set({ state: "denied", body: null }).where(eq(job.id, id));
        await record(
          tx,
          {
            actor: userId,
            action: row.action,
            tokenId: token.id,
            source: row.source,
            target: row.target,
            operationId: id,
            decision: "denied",
            reason: "approval_denied",
          },
          requestId,
        );
        return { status: 200, data: { state: "denied" } };
      },
    };
  const route = endpoint(row.method, row.path);
  if (!route?.write || !authorized(route, row.path, token.scopes, token.apps)) return invalid();
  const request = new Request(app.settings.origin + "/api/management/v1/" + row.path, {
    method: row.method,
    headers: row.version ? { "if-match": '"' + row.version + '"' } : {},
  });
  const access: Access = {
    tx,
    userId,
    requestId,
    app,
    name: ctx.device.member.name,
    token,
    req: request,
    source: row.source,
  };
  if (row.inputHash !== fingerprint(access, row.path, row.body, row.version ?? undefined))
    return invalid();
  const plan = await prepare(access, route, row.path, row.body ?? undefined);
  if (plan instanceof Response) return plan;
  if (
    plan.action !== row.action ||
    plan.target !== row.target ||
    (plan.version ?? null) !== row.version
  )
    return fault(412, "version_conflict", requestId);
  return {
    action: "management.approve",
    target: id,
    requireNewCode: true,
    perform: async () => {
      const applied = await apply(access, row, plan);
      return { status: 200, data: { state: "done", managementId: id, result: applied.data } };
    },
  };
}
