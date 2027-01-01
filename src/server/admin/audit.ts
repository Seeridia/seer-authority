import { randomUUID } from "node:crypto";
import type { Database } from "../db";
import { auditEvent } from "../db/schema";
export type Decision = typeof auditEvent.$inferSelect.decision;
export type Event = Pick<
  typeof auditEvent.$inferInsert,
  | "action"
  | "decision"
  | "actor"
  | "target"
  | "operationId"
  | "reason"
  | "resource"
  | "tokenId"
  | "source"
>;
export const referenceId = () => `req_${randomUUID()}`;
export function record(db: Database, event: Event, requestId = referenceId()) {
  return db.insert(auditEvent).values({ ...event, id: randomUUID(), requestId });
}
export function fault(status: number, code: string, requestId = referenceId(), extra?: object) {
  return Response.json(
    { code, requestId, retryable: status === 503 || status === 429, ...extra },
    {
      status,
      headers: {
        "cache-control": "private, no-store",
        ...(status === 429 ? { "retry-after": "60" } : {}),
      },
    },
  );
}
export function result(status: number, data: Record<string, unknown>, headers?: Headers) {
  const out = new Headers(headers);
  out.set("cache-control", "private, no-store");
  return status === 204
    ? new Response(null, { status, headers: out })
    : Response.json(data, { status, headers: out });
}
type SelfAction =
  | "signout"
  | "session.revoke-self"
  | "session.revoke-all"
  | "account.register"
  | "account.recovery"
  | "email.request"
  | "email.confirm"
  | "email.cancel"
  | "password.reset"
  | "password.change"
  | "github.link"
  | "github.unlink"
  | "passkey.add"
  | "passkey.remove"
  | "factor.activate"
  | "factor.codes";
export function selfEvent(tx: Database, userId: string, action: SelfAction, operationId?: string) {
  return record(tx, {
    action,
    operationId,
    actor: userId,
    target: userId,
    decision: "allowed",
    reason: "applied",
  });
}
