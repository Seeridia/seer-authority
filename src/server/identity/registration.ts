import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { selfEvent } from "../admin/audit";
import { user } from "../db/auth-schema";
import { principal } from "../db/schema";
import { placeholderEmail } from "./address";
import { findIdentity, rejected } from "./common";

// Called inside the transaction that spends the email or external identity proof.
// The namespace lock also serializes existing activation links. A collision
// rolls back proof consumption so the user can choose a different handle.
export async function registerVerified(tx: Tx, handle: string, email?: string) {
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${handle}, 0))`);
  if (await findIdentity(tx, handle)) throw rejected(409, "username_unavailable");
  const id = randomUUID();
  const [created] = await tx
    .insert(user)
    .values({
      id,
      username: handle,
      displayUsername: handle,
      name: handle,
      email: email ?? placeholderEmail(id),
      emailVerified: !!email,
    })
    .onConflictDoNothing()
    .returning({ id: user.id });
  if (!created) throw rejected(400, "invalid_link");
  await tx.insert(principal).values({ userId: id });
  await selfEvent(tx, id, "account.register");
  return id;
}
