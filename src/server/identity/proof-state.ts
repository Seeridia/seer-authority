import { createHmac } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { verification } from "../db/auth-schema";
import { mailJob } from "../db/schema";

export const keyed = (key: string, value: string) =>
  createHmac("sha256", key).update(value).digest("base64url");
export const proofId = (key: string, kind: string, owner: string) =>
  keyed(key, `proof.${kind}.${owner}`);

// The one global grant can be retired by its owner only. Never delete the
// installation-wide seal, including when an administrator is removed.
export const bootstrapSlot = "seer.bootstrap";
export const bootstrapPending = (key: string, userId: string) =>
  `seer.bootstrap.pending.${proofId(key, "bootstrap", userId)}`;

// Other short-lived challenges carry version snapshots. Owner-scoped links
// and queued mail must also disappear before a new security version commits.
export async function expireAccountProofs(tx: Tx, key: string, userId: string) {
  await tx
    .delete(verification)
    .where(
      and(
        eq(verification.id, bootstrapSlot),
        eq(verification.identifier, bootstrapPending(key, userId)),
      ),
    );
  const ids = [
    "reset",
    "change",
    "confirm-github",
    "enroll",
    "security-key-register",
    "github-recent",
    "external-recent",
  ].map((kind) => proofId(key, kind, userId));
  await tx.delete(verification).where(inArray(verification.id, ids));
  await tx
    .update(mailJob)
    .set({ payload: null, status: "expired" })
    .where(and(inArray(mailJob.ownerHash, ids), eq(mailJob.status, "queued")));
}
