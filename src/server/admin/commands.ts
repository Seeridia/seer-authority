import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { adminSession, operation } from "../db/schema";
import { keyed, random } from "../identity/common";
import { factorQuery, verifyFactor } from "../identity/verification";
import { fault, record, result } from "./audit";
import { type Acting, expired, stepBody } from "./session";

export type Outcome = {
  reveal?: string;
  status: number;
  data?: Record<string, unknown>;
  pending?: boolean;
};
export type Plan = {
  action: string;
  target: string;
  version?: number;
  resource?: string;
  requireNewCode?: boolean;
  reason?: "restored" | "access_removed" | "security_review";
  perform: (id: string) => Promise<Outcome>;
};
export type Prepare = () => Promise<Plan | Response>;
const ttl = 300000;
const recentMs = 10 * 60_000;
export class VerificationExpired extends Error {
  constructor(readonly sessionEnded: boolean) {
    super("Management verification expired");
  }
}
// This list is deliberately closed. Adding a new command never makes it
// eligible for session verification implicitly.
const routine = new Set([
  "client.create",
  "client.update",
  "group.create",
  "group.rename",
  "member.add",
  "member.remove",
]);
const byId = (id: string) => eq(operation.id, id);
export function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical);
  if (value && typeof value === "object")
    return Object.fromEntries(
      Object.entries(value)
        .sort(([x], [y]) => (x < y ? -1 : x > y ? 1 : 0))
        .map(([key, v]) => [key, canonical(v)]),
    );
  return value;
}
export function match(req: Request) {
  const raw = req.headers.get("if-match");
  const version = raw?.match(/^"([1-9]\d{0,8})"$/)?.[1];
  return version ? Number(version) : undefined;
}
export async function prove(ctx: Acting, raw: unknown) {
  const { tx, userId, app, session, requestId } = ctx;
  const parsed = stepBody.safeParse(raw);
  if (!parsed.success) return fault(400, "invalid_request", requestId);
  const [op] = await tx
    .select()
    .from(operation)
    .where(
      and(
        eq(operation.userId, userId),
        eq(operation.scope, session.id),
        eq(operation.challenge, parsed.data.challenge),
        eq(operation.state, "challenge"),
      ),
    )
    .for("update");
  if (!op || op.expiresAt <= new Date() || op.provedAt)
    return fault(403, "challenge_expired", requestId);
  const scope = ["admin-operation", session.id, op.id, op.inputHash, parsed.data.challenge];
  if (parsed.data.action)
    return factorQuery(tx, app.settings, ctx.device, parsed.data.action, scope);
  const proof = await verifyFactor(tx, app.settings, userId, parsed.data, scope);
  if (proof !== "accepted") {
    await record(
      tx,
      {
        actor: userId,
        action: "admin.proof",
        decision: "denied",
        target: op.target,
        reason: "invalid_code",
        operationId: op.id,
      },
      requestId,
    );
    return fault(
      proof === "limited" ? 429 : 403,
      proof === "limited" ? "rate_limited" : "invalid_code",
      requestId,
    );
  }
  if (op.expiresAt <= new Date() || expired(session))
    return fault(403, "challenge_expired", requestId);
  await tx.update(operation).set({ provedAt: new Date(), challenge: null }).where(byId(op.id));
  return result(204, {});
}

export async function command(ctx: Acting, body: unknown, prepare: Prepare) {
  const { tx, req, userId, session, requestId } = ctx;
  const key = req.headers.get("idempotency-key");
  if (!key || !/^[-\w]{16,128}$/.test(key)) return fault(400, "invalid_key", requestId);
  const keyHash = keyed(ctx.app.settings.secret, `command.${key}`);
  const inputHash = keyed(
    ctx.app.settings.secret,
    JSON.stringify([
      req.method,
      new URL(req.url).pathname,
      req.headers.get("if-match"),
      canonical(body),
    ]),
  );
  const [existing] = await tx
    .select()
    .from(operation)
    .where(and(eq(operation.userId, userId), eq(operation.keyHash, keyHash)))
    .for("update");
  if (existing) {
    if (inputHash !== existing.inputHash) return fault(409, "idempotency_conflict", requestId);
    if (existing.status) return result(existing.status, existing.result ?? {});
  }
  const plan = await prepare();
  if (plan instanceof Response) return plan;
  const { action, target, version } = plan;
  if (version === undefined ? req.headers.has("if-match") : version !== match(req)) {
    await record(
      tx,
      { actor: userId, action, target, decision: "denied", reason: "version_conflict" },
      requestId,
    );
    return fault(412, "version_conflict", requestId);
  }
  if (expired(session)) return fault(403, "admin_session_required", requestId);
  const id = existing?.id ?? randomUUID();
  const now = Date.now();
  // Old clients label their initial request "continue to verification".
  // Require an explicit confirmation before that request can commit a change.
  const eligible = ctx.confirmed && routine.has(action) && !plan.requireNewCode;
  const verified = session.verifiedAt?.getTime();
  const until = Math.min((verified ?? 0) + recentMs, session.expiresAt.getTime());
  const reuse =
    !existing &&
    eligible &&
    verified !== undefined &&
    verified >= session.createdAt.getTime() &&
    verified <= now &&
    now < until;
  if (!existing || existing.scope !== session.id || existing.expiresAt.getTime() <= now) {
    const fields = {
      challenge: reuse ? null : random(),
      expiresAt: new Date(reuse ? until : Math.min(now + ttl, session.expiresAt.getTime())),
      provedAt: reuse ? session.verifiedAt : null,
      scope: session.id,
    };
    if (existing) await tx.update(operation).set(fields).where(byId(id));
    else
      await tx.insert(operation).values({
        id,
        userId,
        ...fields,
        keyHash,
        inputHash,
        targetVersion: version,
        action,
        target,
        state: "challenge",
      });
    if (!reuse)
      return fault(403, "step_up_required", requestId, {
        challenge: fields.challenge,
        expiresAt: fields.expiresAt,
      });
  } else if (!existing.provedAt) {
    return fault(403, "step_up_required", requestId, {
      challenge: existing.challenge,
      expiresAt: existing.expiresAt,
    });
  } else if (
    existing.target !== target ||
    existing.action !== action ||
    existing.targetVersion !== (version ?? null)
  ) {
    return fault(412, "version_conflict", requestId);
  }
  await tx.execute(sql`select set_config('seer.operation_id', ${id}, true)`);
  const outcome = await plan.perform(id);
  const sessionEnded = expired(session);
  if (sessionEnded || (existing?.expiresAt.getTime() ?? until) <= Date.now())
    throw new VerificationExpired(sessionEnded);
  if (reuse) {
    await record(
      tx,
      {
        actor: userId,
        action: "admin.proof",
        decision: "allowed",
        target,
        reason: "recent_verification",
        operationId: id,
      },
      requestId,
    );
  } else if (
    eligible &&
    existing?.provedAt &&
    existing.provedAt.getTime() <= now &&
    (verified === undefined || verified > now || existing.provedAt.getTime() > verified)
  ) {
    // Only a fresh proof can advance the fixed window. A late submission of an
    // older proof must never move a more recent verification backwards.
    await tx
      .update(adminSession)
      .set({ verifiedAt: existing.provedAt })
      .where(eq(adminSession.id, session.id));
  }
  const data = outcome.status === 204 ? {} : { ...outcome.data, requestId, operationId: id };
  await tx
    .update(operation)
    .set({
      status: outcome.status,
      state: outcome.pending ? "pending" : "done",
      approvalRole: outcome.pending ? session.roleRevision : null,
      approvalSecurity: outcome.pending ? session.securityVersion : null,
      result: data,
      challenge: null,
      expiresAt: new Date(Date.now() + 86400_000),
    })
    .where(byId(id));
  await record(
    tx,
    {
      actor: userId,
      action,
      target,
      decision: outcome.pending ? "pending" : "allowed",
      resource: plan.resource,
      reason: outcome.pending ? "delivery_required" : (plan.reason ?? "applied"),
      operationId: id,
    },
    requestId,
  );
  // A new personal token is returned exactly once, outside the persisted replay record.
  return result(outcome.status, outcome.reveal ? { ...data, secret: outcome.reveal } : data);
}
