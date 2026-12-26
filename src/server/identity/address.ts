import { and, eq } from "drizzle-orm";
import type { Database } from "../db";
import { account } from "../db/auth-schema";

// Better Auth requires a non-null address. This internal value is neither
// a contact address nor a verified identity claim.
export const placeholderEmail = (userId: string) => `${userId}@github.seer.invalid`;
export const isPlaceholderEmail = (email: string) => /(?:@|\.)invalid\.?$/i.test(email.trim());

export async function githubBound(tx: Database, userId: string) {
  const rows = await tx
    .select({ subject: account.accountId })
    .from(account)
    .where(and(eq(account.userId, userId), eq(account.providerId, "github")))
    .for("share");
  return rows.length === 1 && /^[1-9]\d{0,19}$/.test(rows[0]?.subject ?? "");
}

export async function usableIdentity(
  tx: Database | undefined,
  member: { id: string; email: string; emailVerified: boolean },
) {
  if (!member.email || !isPlaceholderEmail(member.email))
    return !!member.email && member.emailVerified;
  return (
    !!tx &&
    !member.emailVerified &&
    member.email === placeholderEmail(member.id) &&
    githubBound(tx, member.id)
  );
}
