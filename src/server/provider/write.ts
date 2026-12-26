import { and, eq, sql } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import type { Database } from "../db";
import { pending } from "../db/schema";

export type Write = { tx: Tx; beginIssuance: (id: string) => Promise<void> };
const unavailable = () =>
  Response.json(
    { error: "temporarily_unavailable" },
    { status: 503, headers: { "Cache-Control": "private, no-store" } },
  );

// Better Auth can signal failure with a response or a thrown error. Its
// consumption of the code and our locks precede the savepoint. Keep both if
// signing fails, discarding the uncommitted tokens and ending this grant.
export async function providerWrite(db: Database, operation: (write: Write) => Promise<Response>) {
  try {
    return await db.transaction(async (tx) => {
      let issuing: string | undefined;
      try {
        const response = await operation({
          tx,
          async beginIssuance(id) {
            if (issuing) throw new Error("Duplicate issuance");
            await tx.execute(sql`SAVEPOINT authority_issue`);
            issuing = id;
          },
        });
        // Pre-issuance 4xx responses may record failed attempts or consume a code.
        if (response.status >= 500 || (issuing && !response.ok))
          throw new Error("Incomplete provider write");
        return response;
      } catch (error) {
        if (!issuing) throw error;
        await tx.execute(sql`ROLLBACK TO SAVEPOINT authority_issue`);
        await tx
          .update(pending)
          .set({ state: "revoked" })
          .where(and(eq(pending.id, issuing), eq(pending.state, "code_issued")));
        return unavailable();
      }
    });
  } catch {
    // Connection or commit failures have unknown outcomes. Never retry here.
    return unavailable();
  }
}
