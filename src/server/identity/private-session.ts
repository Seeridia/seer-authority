import { and, eq } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { session } from "../db/auth-schema";
import { confirmed } from "./center";
import type { Auth } from "./common";

// Better Auth needs a subject even for server-only factor operations. Never
// send these headers to a client. The caller must remove the temporary
// session, retire all sessions, or roll back the enclosing savepoint.
export async function privateHeaders(auth: Auth, userId: string, tx?: Tx) {
  const { headers } = await confirmed.run({ id: userId, tx }, () =>
    auth.api.issueVerifiedSession({ returnHeaders: true }),
  );
  const cookie = headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
  return new Headers({ cookie });
}

export async function spendBackup(tx: Tx, auth: Auth, userId: string, code: string) {
  const result = await auth.api.verifyBackupCode({
    headers: await privateHeaders(auth, userId),
    body: { code, disableSession: true },
  });
  if (!result.token || result.user.id !== userId) throw new Error("Unconfirmed recovery session");
  const removed = await tx
    .delete(session)
    .where(and(eq(session.userId, userId), eq(session.token, result.token)))
    .returning({ id: session.id });
  if (removed.length !== 1) throw new Error("Recovery session cleanup failed");
}
