import { sql } from "drizzle-orm";
import type { Database } from "../db";

// Prune bounded batches. Never remove pending/unknown deliveries, orphan live
// admissions, remove a consent or shorten the lifetime of a live proof.
const jobs = {
  sessions: ["session", "expires_at <= now()"],
  administrators: [
    "admin_session",
    "expires_at <= now() OR last_active<=now()-interval '30 minutes'",
  ],
  verification: ["verification", "expires_at <= now()"],
  attempts: ["identity_attempt", "expires_at <= now()"],
  steps: ["browser_step", "expires_at <= now()"],
  accessTokens: ["oauth_access_token", "expires_at <= now()"],
  assertions: ["oauth_client_assertion", "expires_at <= now()"],
  transactions: [
    "auth_transaction",
    `expires_at<now()-interval '1 day' AND NOT EXISTS
   (SELECT 1 FROM admission WHERE transaction_id=auth_transaction.id AND released_at IS NULL AND expires_at>now())`,
  ],
  management: ["management_request", "expires_at < now() - interval '30 days'"],
  actions: [
    "admin_operation",
    `(state='challenge' AND expires_at<=now()) OR
    (state IN ('done','failed') AND expires_at<now()-interval '30 days')`,
  ],
  mail: ["mail_job", "status IN ('sent','expired') AND created_at<now()-interval '7 days'"],
  notices: [
    "revocation_outbox",
    `state='sent' AND sent_at<now()-interval '30 days' AND NOT EXISTS
    (SELECT FROM admin_operation WHERE id=revocation_outbox.operation_id)`,
  ],
} as const;

export async function maintain(db: Database, apply = false) {
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(417740603)`);
    const report: Record<string, number> = {};
    // Inputs to the SQL are a closed list of table names and fixed predicates.
    for (const [label, [table, where]] of Object.entries(jobs)) {
      const limit = `SELECT ctid FROM "${table}" WHERE ${where} LIMIT 500 FOR UPDATE SKIP LOCKED`;
      const query = apply ? `DELETE FROM "${table}" WHERE ctid IN (${limit})` : limit;
      report[label] = (await tx.execute(sql.raw(query))).rowCount ?? 0;
    }
    if (apply) {
      // Preserve idempotency results, but discard an expired confirmation's draft promptly.
      report.expiredManagementDrafts =
        (
          await tx.execute(sql`UPDATE management_request SET body=null
          WHERE id IN (SELECT id FROM management_request
            WHERE state='pending' AND body IS NOT NULL AND expires_at<=now()
            LIMIT 500 FOR UPDATE SKIP LOCKED)`)
        ).rowCount ?? 0;
      report.expiredMail =
        (
          await tx.execute(sql`UPDATE mail_job SET payload=null,status='expired'
    WHERE id IN (SELECT id FROM mail_job WHERE status='queued' AND expires_at<=now() LIMIT 500 FOR UPDATE SKIP LOCKED)`)
        ).rowCount ?? 0;
      // A process may have exited after SMTP accepted the message. Retrying
      // would send a duplicate. Preserve the unknown outcome for investigation.
      report.interruptedMail =
        (
          await tx.execute(sql`UPDATE mail_job SET payload=null,status='unknown'
    WHERE id IN (SELECT id FROM mail_job WHERE status='sending' AND expires_at<now()-interval '1 minute' LIMIT 500 FOR UPDATE SKIP LOCKED)`)
        ).rowCount ?? 0;
    }
    return { applied: apply, batchLimit: 500, counts: report };
  });
}
