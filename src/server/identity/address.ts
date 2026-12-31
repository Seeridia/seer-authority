import { and, eq, isNotNull } from "drizzle-orm";
import type { Database } from "../db";
import { account, passkey, user } from "../db/auth-schema";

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

// The placeholder is never itself a login factor. A verified alternative must
// remain usable when the last upstream binding is removed.
export async function hasAnchor(tx: Database, userId: string) {
  const [member] = await tx
    .select({ email: user.email, verified: user.emailVerified })
    .from(user)
    .where(eq(user.id, userId));
  if (!member || member.verified || member.email !== placeholderEmail(userId)) return false;
  const links = await tx
    .select({ provider: account.providerId, subject: account.accountId })
    .from(account)
    .where(eq(account.userId, userId))
    .for("share");
  if (
    links.some(({ provider, subject }) =>
      provider === "github"
        ? /^[1-9][0-9]{0,19}$/.test(subject)
        : /^oidc:[a-zA-Z0-9_-]{43}$/.test(provider) && !!subject,
    )
  )
    return true;
  const [password] = await tx
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, "credential"),
        eq(account.accountId, userId),
        isNotNull(account.password),
      ),
    );
  if (password) return true;
  const [key] = await tx.select({ id: passkey.id }).from(passkey).where(eq(passkey.userId, userId));
  return !!key;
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
    hasAnchor(tx, member.id)
  );
}
