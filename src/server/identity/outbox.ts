import { randomUUID } from "node:crypto";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, asc, eq } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { verification } from "../db/auth-schema";
import { mailJob } from "../db/schema";
import { isPlaceholderEmail } from "./address";
import type { Identity, putProof } from "./common";
import type { Mail } from "./mail";

export async function enqueue(
  tx: Tx,
  key: string,
  mail: Mail,
  proof?: Awaited<ReturnType<typeof putProof>>,
) {
  if (isPlaceholderEmail(mail.to)) return;
  const payload = await symmetricEncrypt({ key, data: JSON.stringify(mail) });
  if (proof)
    await tx
      .update(mailJob)
      .set({ payload: null, status: "expired" })
      .where(and(eq(mailJob.ownerHash, proof.id), eq(mailJob.status, "queued")));
  await tx.insert(mailJob).values({
    id: randomUUID(),
    payload,
    ownerHash: proof?.id,
    proofHash: proof?.identifier,
    expiresAt: proof?.expiresAt ?? new Date(Date.now() + 86400_000),
  });
}

// Claim and remove the sensitive payload before network I/O. If SMTP accepts
// the message but the result is lost we cannot safely resend the same job.
export async function deliverMail({ db, settings }: Identity, limit = 16) {
  const send = settings.mailer;
  if (!send) return { sent: 0, unknown: 0 };
  const report = { sent: 0, unknown: 0 };
  for (let i = 0; i < limit; i++) {
    const job = await db.transaction(async (tx) => {
      const [row] = await tx
        .select()
        .from(mailJob)
        .where(eq(mailJob.status, "queued"))
        .orderBy(asc(mailJob.createdAt))
        .limit(1)
        .for("update", { skipLocked: true });
      if (!row) return;
      const valid =
        !row.proofHash ||
        (
          await tx
            .select({ id: verification.id })
            .from(verification)
            .where(
              and(
                eq(verification.id, row.ownerHash ?? ""),
                eq(verification.identifier, row.proofHash),
              ),
            )
        ).length === 1;
      const skip = !row.payload || !valid || row.expiresAt.getTime() <= Date.now();
      await tx
        .update(mailJob)
        .set({
          status: skip ? "expired" : "sending",
          payload: null,
          ...(skip ? {} : { expiresAt: new Date(Date.now() + 60000) }),
        })
        .where(eq(mailJob.id, row.id));
      return skip ? null : row;
    });
    if (job === undefined) break;
    if (!job?.payload) continue;
    let status: "sent" | "unknown" = "unknown";
    try {
      const data = await symmetricDecrypt({ key: settings.secret, data: job.payload });
      const mail = JSON.parse(data) as Mail;
      if (isPlaceholderEmail(mail.to)) throw new Error("Invalid mail target");
      await send(mail);
      status = "sent";
    } catch {
      /* Delivery errors can include credentials and recipient addresses. */
    }
    await db.update(mailJob).set({ status }).where(eq(mailJob.id, job.id));
    report[status]++;
  }
  return report;
}
