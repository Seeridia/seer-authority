import { and, eq, isNull, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { membershipReview } from "../../lib/membership";
import type { Database } from "../db";
import { oauthAccessToken, oauthClient, oauthConsent, session, user } from "../db/auth-schema";
import {
  accessTests,
  clientPolicy,
  grantVersion,
  membership,
  pending,
  principal,
} from "../db/schema";
import { expireAccountProofs } from "../identity/proof-state";
import { readyFactor, type Tx } from "./eligibility";
import { application, groupsOf, membershipAllows, published } from "./rules";

// Shared by protocol checks, the administrator API and isolated verification.
export async function lockOwner(tx: Tx, userId: string) {
  const [account] = await tx
    .select()
    .from(principal)
    .where(eq(principal.userId, userId))
    .for("update");
  if (!account) throw new Error("Missing account policy");
  return account;
}

type Scope = { userId: string; clientId?: string } | { userId?: string; clientId: string };
export async function retire(tx: Tx, scope: Scope) {
  const { userId, clientId } = scope;
  if (!userId && !clientId) throw new Error("Missing revocation scope");
  await tx
    .update(pending)
    .set({ state: "revoked" })
    .where(
      and(
        userId ? eq(pending.userId, userId) : undefined,
        clientId ? eq(pending.clientId, clientId) : undefined,
      ),
    );
  await tx
    .update(oauthAccessToken)
    .set({ revoked: new Date() })
    .where(
      and(
        userId ? eq(oauthAccessToken.userId, userId) : undefined,
        clientId ? eq(oauthAccessToken.clientId, clientId) : undefined,
        isNull(oauthAccessToken.revoked),
      ),
    );
  await tx
    .delete(oauthConsent)
    .where(
      and(
        userId ? eq(oauthConsent.userId, userId) : undefined,
        clientId ? eq(oauthConsent.clientId, clientId) : undefined,
      ),
    );
}

export async function invalidate(tx: Tx, userId: string, clientId: string) {
  await tx
    .insert(grantVersion)
    .values({ userId, clientId, version: 2 })
    .onConflictDoUpdate({
      target: [grantVersion.userId, grantVersion.clientId],
      set: { version: sql`${grantVersion.version} + 1` },
    });
  await retire(tx, { userId, clientId });
}

export function withdraw(db: Database, userId: string, clientId: string) {
  return db.transaction(async (tx) => {
    await lockOwner(tx, userId);
    await invalidate(tx, userId, clientId);
  });
}

export function setMembership(
  db: Database,
  userId: string,
  group: string,
  present: boolean,
  assignedBy?: string,
) {
  return updateMemberships(db, userId, [{ group, present }], assignedBy);
}
type MembershipChange = { group: string; present: boolean };

export function updateMemberships(
  db: Database,
  userId: string,
  changes: MembershipChange[],
  assignedBy?: string,
) {
  return db.transaction(async (tx) => {
    const owner = await lockOwner(tx, userId);
    const apply = await prepareMemberships(tx, owner, changes, assignedBy);
    if (typeof apply === "string") throw new Error(apply);
    await apply?.();
  });
}

// The caller holds the principal lock through approval and execution. Admin
// commands prepare again on every request, including after a step-up challenge.
export async function prepareMemberships(
  tx: Tx,
  owner: typeof principal.$inferSelect,
  changes: MembershipChange[],
  assignedBy?: string,
) {
  const { userId, disabled } = owner;
  const before = await groupsOf(tx, userId);
  const desired = new Set(before);
  for (const { group, present } of changes) {
    if (present) desired.add(group);
    else desired.delete(group);
  }
  const after = [...desired];
  const added = after.filter((group) => !before.includes(group));
  const removed = before.filter((group) => !desired.has(group));
  if (!added.length && !removed.length) return;

  const [member] = await tx
    .select({
      id: user.id,
      name: user.name,
      emailVerified: user.emailVerified,
      enabled: user.twoFactorEnabled,
    })
    .from(user)
    .where(eq(user.id, userId))
    .for("share");
  if (!member) throw new Error("Missing account");
  const person = {
    ...member,
    disabled,
    groups: before,
    mfa: !!member.enabled && (await readyFactor(tx, userId)),
  };
  const rows = await tx.select().from(clientPolicy).orderBy(clientPolicy.clientId).for("share");
  const apps = rows.map((row) => application(row));
  const { book } = await published(tx);
  const [suite] = await tx.select().from(accessTests).where(eq(accessTests.key, "suite"));
  const { conflict } = membershipReview(book, apps, person, after, suite?.cases ?? []);
  if (conflict) return conflict;

  return async () => {
    // Rejoining an expired group must not reactivate a grant from a prior term.
    for (const group of added) {
      const expired = await tx
        .delete(membership)
        .where(
          and(
            eq(membership.userId, userId),
            eq(membership.group, group),
            sql`${membership.expiresAt} <= statement_timestamp()`,
          ),
        )
        .returning({ id: membership.userId });
      if (expired.length) {
        for (const app of apps)
          if (
            !membershipAllows(book, app, userId, before) &&
            membershipAllows(book, app, userId, after)
          )
            await invalidate(tx, userId, app.id);
      }
    }
    for (const group of removed) {
      await tx
        .delete(membership)
        .where(and(eq(membership.userId, userId), eq(membership.group, group)));
    }
    if (added.length)
      await tx.insert(membership).values(added.map((group) => ({ userId, group, assignedBy })));
    for (const app of apps) {
      if (
        membershipAllows(book, app, userId, before) &&
        !membershipAllows(book, app, userId, after)
      )
        await invalidate(tx, userId, app.id);
    }
  };
}

export function enableClient(db: Database, clientId: string, enabled: boolean) {
  return db.transaction(async (tx) => {
    const [policy] = await tx
      .select()
      .from(clientPolicy)
      .where(eq(clientPolicy.clientId, clientId))
      .for("update");
    if (!policy) throw new Error("Missing client policy");
    if (policy.enabled === enabled) return;
    await tx
      .update(clientPolicy)
      .set({ enabled, version: policy.version + 1 })
      .where(eq(clientPolicy.clientId, clientId));
    await tx
      .update(oauthClient)
      .set({ disabled: !enabled })
      .where(eq(oauthClient.clientId, clientId));
    await retire(tx, { clientId });
  });
}

export function disableAccount(db: Database, key: string, userId: string, disabled: boolean) {
  return db.transaction(async (tx) => {
    const account = await lockOwner(tx, userId);
    if (account.disabled === disabled) return;
    await expireAccountProofs(tx, key, userId);
    await tx
      .update(principal)
      .set({
        disabled,
        version: account.version + 1,
        securityVersion: account.securityVersion + 1,
      })
      .where(eq(principal.userId, userId));
    await retire(tx, { userId });
    if (disabled) await tx.delete(session).where(eq(session.userId, userId));
  });
}

export function changeEmail(db: Database, key: string, userId: string, input: string) {
  const email = z.email().max(254).parse(input.toLowerCase());
  return db.transaction(async (tx) => {
    const account = await lockOwner(tx, userId);
    await expireAccountProofs(tx, key, userId);
    await tx.update(user).set({ email, emailVerified: false }).where(eq(user.id, userId));
    await tx
      .update(principal)
      .set({ securityVersion: account.securityVersion + 1 })
      .where(eq(principal.userId, userId));
    await retire(tx, { userId });
  });
}

// Caller holds the same principal lock used by authorization and admission.
// Rotate the version even when a browser is kept for an in-progress change.
export async function retireIdentity(
  tx: Tx,
  key: string,
  userId: string,
  keepSessionId?: string,
  changeUntil: Date | null = null,
) {
  await expireAccountProofs(tx, key, userId);
  await tx
    .update(principal)
    .set({
      version: sql`${principal.version}+1`,
      securityVersion: sql`${principal.securityVersion}+1`,
      emailChangeUntil: changeUntil,
    })
    .where(eq(principal.userId, userId));
  await retire(tx, { userId });
  const affected = and(
    eq(session.userId, userId),
    keepSessionId ? ne(session.id, keepSessionId) : undefined,
  );
  await tx.delete(session).where(affected);
  const [remaining] = await tx.select({ id: session.id }).from(session).where(affected).limit(1);
  if (remaining) throw new Error("Incomplete session revocation");
}
