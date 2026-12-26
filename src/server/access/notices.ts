import { randomUUID } from "node:crypto";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import { record } from "../admin/audit";
import { outbox } from "../db/schema";
import type { Tx } from "./eligibility";

const request = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("claim") }),
  z.strictObject({ action: z.literal("ack"), id: z.uuid(), lease: z.uuid() }),
]);
const headers = { "cache-control": "private, no-store" };
const maximum = 6;
export async function notices(tx: Tx, clientId: string, raw: unknown, now: Date) {
  const parsed = request.safeParse(raw);
  if (!parsed.success)
    return Response.json(
      { code: "invalid_request", requestId: randomUUID() },
      { status: 400, headers },
    );
  if (parsed.data.action === "ack") {
    const { id, lease } = parsed.data;
    // A stale receipt can neither acknowledge a newer lease nor reveal whether
    // another application has this access record.
    await tx
      .update(outbox)
      .set({ state: "sent", sentAt: now, lease: null })
      .where(
        and(
          eq(outbox.clientId, clientId),
          eq(outbox.id, id),
          eq(outbox.lease, lease),
          eq(outbox.state, "leased"),
          gt(outbox.due, now),
        ),
      );
    return new Response(null, { status: 204, headers });
  }
  const rows = await tx
    .select()
    .from(outbox)
    .where(
      and(
        eq(outbox.clientId, clientId),
        inArray(outbox.state, ["ready", "leased"]),
        lte(outbox.due, now),
      ),
    )
    .orderBy(outbox.due, outbox.id)
    .limit(25)
    .for("update", { skipLocked: true });
  const items = [];
  for (const row of rows) {
    if (row.attempts >= maximum) {
      await tx.update(outbox).set({ state: "failed", lease: null }).where(eq(outbox.id, row.id));
      await record(tx, {
        action: "notice.delivery",
        target: clientId,
        operationId: row.operationId,
        decision: "failed",
        reason: "retry_exhausted",
      });
      continue;
    }
    const lease = randomUUID();
    const due = new Date(now.getTime() + 30000 * 2 ** row.attempts);
    await tx
      .update(outbox)
      .set({ lease, state: "leased", due, attempts: row.attempts + 1 })
      .where(eq(outbox.id, row.id));
    items.push({ id: row.id, accessId: row.accessId, lease });
  }
  return Response.json({ items }, { headers });
}
