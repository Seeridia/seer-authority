import { and, eq } from "drizzle-orm";
import type { Catalog } from "../admin/catalog";
import { pending } from "../db/schema";
import { type Authorization, digest, fingerprint } from "../provider/request";
import { type Actor, eligible, reference, type Tx } from "./eligibility";

export async function currentTransaction(
  tx: Tx,
  actor: Actor,
  filter: {
    query?: Authorization;
    nonce: string;
    id?: string;
  },
  clock = () => new Date(),
  apps?: Catalog,
) {
  const access = await eligible(tx, actor, clock, apps);
  if (!access) return;
  const [flow] = await tx
    .select()
    .from(pending)
    .where(
      and(
        eq(pending.clientId, actor.clientId),
        eq(pending.userId, actor.userId),
        eq(pending.sessionId, actor.sessionId),
        eq(pending.nonceHash, digest(filter.nonce)),
      ),
    )
    .for("update");
  const now = clock();
  if (
    !flow ||
    access.sessionExpiresAt <= now ||
    flow.expiresAt <= now ||
    flow.connectionVersion !== access.connectionVersion ||
    reference(flow) !== reference(access)
  )
    return;
  if (
    access.proofRequired &&
    flow.state !== "pending" &&
    (!flow.verifiedAt || now.getTime() >= flow.verifiedAt.getTime() + 300_000)
  )
    return;
  if (filter.id && flow.id !== filter.id) return;
  if (filter.query && flow.requestHash !== fingerprint(filter.query)) return;
  return { access, flow, now };
}
