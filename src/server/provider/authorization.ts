import { AsyncLocalStorage } from "node:async_hooks";
import type { OAuthOptions } from "@better-auth/oauth-provider";
import { APIError } from "better-auth/api";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { type Actor, eligible, reference, type Tx } from "../access/eligibility";
import { currentTransaction } from "../access/transaction";
import { record } from "../admin/audit";
import type { Catalog } from "../admin/catalog";
import type { Database } from "../db";
import { pending } from "../db/schema";
import { recordLoginSource } from "../identity/connection-policy";
import type { Flow } from "./browser-step";
import type { Incoming } from "./flow";
import { digest, fingerprint, parseStored, signedFields } from "./request";
import { issuingTransaction, tokenTransaction } from "./token-binding";
import type { Write } from "./write";

// Isolate simultaneous tabs. The client ID here is from a strictly checked
// authorization request or a server-opened, provider-signed continuation.
type Context = Incoming & {
  denied?: boolean;
  reference?: string;
  accepting?: boolean;
  grantedScope?: string;
  issued?: Actor;
  nativeChallenge?: boolean;
  switchFrom?: string;
  authenticatedFactor?: string;
  snapshot?: Flow["snapshot"];
  challengeFailed?: boolean;
  throttled?: boolean;
  retry?: boolean;
};
export const authorization = new AsyncLocalStorage<Context>();

// A claimed login step only has a reservation when switching accounts.
// Frames omit the issuer cookie during login. If present, it must still
// belong to the original session, never a different login in another tab.
export async function loginBinding(tx: Tx, id: string, sessionId?: string) {
  const [row] = await tx
    .select({ state: pending.state, sessionId: pending.sessionId, expiresAt: pending.expiresAt })
    .from(pending)
    .where(eq(pending.id, id));
  if (
    row &&
    (row.state !== "selecting" ||
      row.expiresAt <= new Date() ||
      (sessionId && row.sessionId !== sessionId))
  )
    return;
  return { switchFrom: row?.sessionId };
}

export async function resume(db: Database, userId: string, sessionId: string, accept: boolean) {
  const ctx = authorization.getStore();
  if (!ctx) return false;
  const query = signedFields(ctx.params);
  return db.transaction(async (tx) => {
    const current = await currentTransaction(
      tx,
      { userId, sessionId, clientId: query.client_id },
      { id: ctx.id, nonce: query.nonce, query },
    );
    if (current?.flow.state !== "verified") return false;
    await tx
      .update(pending)
      .set({ state: accept ? "consenting" : "denied" })
      .where(eq(pending.id, ctx.id));
    if (!accept)
      await record(tx, {
        action: "consent.decline",
        actor: userId,
        target: query.client_id,
        decision: "denied",
        reason: "declined",
      });
    ctx.reference = reference(current.flow);
    ctx.accepting = accept;
    return true;
  });
}

export function postLogin(db: Database): NonNullable<OAuthOptions<string[]>["postLogin"]> {
  return {
    page: "/challenge",
    async shouldRedirect({ user, session, isContinuation }) {
      const ctx = authorization.getStore();
      if (!ctx) throw new APIError("FORBIDDEN");
      const fields = signedFields(ctx.params);
      const result = await db.transaction(async (tx) => {
        if (isContinuation) {
          if (ctx.authenticatedFactor !== user.id) return;
          const current = await currentTransaction(
            tx,
            { clientId: fields.client_id, userId: user.id, sessionId: session.id },
            { id: ctx.id, query: fields, nonce: fields.nonce },
          );
          return current?.flow.state === "verified" && current.flow.verifiedAt
            ? current.flow
            : undefined;
        }
        // The native password path supplies this callback only for the final
        // session, including after native MFA. SSO must retain its old source.
        if (ctx.passwordLogin) await recordLoginSource(tx, session.id, "password");
        const access = await eligible(tx, {
          clientId: fields.client_id,
          userId: user.id,
          sessionId: session.id,
        });
        if (!access) {
          await record(tx, {
            action: "app.access",
            actor: user.id,
            target: fields.client_id,
            decision: "denied",
            reason: "access_denied",
          });
          return;
        }
        const now = new Date();
        if (
          ctx.snapshot &&
          (ctx.snapshot.userId !== user.id || ctx.snapshot.version !== reference(access))
        )
          return;
        const provedHere = ctx.authenticatedFactor === user.id;
        const needsProof = access.proofRequired && !provedHere;
        const details = {
          id: ctx.id,
          userId: user.id,
          clientId: fields.client_id,
          sessionId: session.id,
          securityVersion: access.securityVersion,
          policyVersion: access.policyVersion,
          grantVersion: access.grantVersion,
          connectionVersion: access.connectionVersion,
          state: needsProof ? ("pending" as const) : ("verified" as const),
          verifiedAt: provedHere ? now : null,
          requestHash: fingerprint(fields),
          nonceHash: digest(fields.nonce),
        };
        // Only the newly sealed browser step may rebind an existing nonce.
        // Never extend the request's original lifetime or reuse an MFA verdict.
        const [row] = ctx.switchFrom
          ? await tx
              .update(pending)
              .set(details)
              .where(
                and(
                  eq(pending.id, ctx.id),
                  eq(pending.state, "selecting"),
                  eq(pending.sessionId, ctx.switchFrom),
                  eq(pending.clientId, details.clientId),
                  eq(pending.nonceHash, details.nonceHash),
                  eq(pending.requestHash, details.requestHash),
                  eq(pending.policyVersion, access.policyVersion),
                  gt(pending.expiresAt, now),
                ),
              )
              .returning()
          : await tx
              .insert(pending)
              .values({ ...details, expiresAt: new Date(now.getTime() + 600_000) })
              .onConflictDoNothing()
              .returning();
        if (row && ctx.passwordLogin)
          await record(
            tx,
            {
              action: "login",
              actor: user.id,
              target: user.id,
              resource: "password",
              decision: "allowed",
              reason: "signed_in",
            },
            await ctx.passwordLogin(tx, user.id),
          );
        return row;
      });
      if (!result) {
        ctx.denied = true;
        return true;
      }
      ctx.reference = reference(result);
      return result.state === "pending";
    },
    consentReferenceId() {
      const current = authorization.getStore();
      if (!current?.reference) throw new APIError("FORBIDDEN");
      return current.reference;
    },
  };
}

const issuedValue = z.object({
  type: z.literal("authorization_code"),
  userId: z.string(),
  sessionId: z.string(),
  referenceId: z.string(),
  query: z.record(z.string(), z.unknown()),
});

// Called immediately before the provider persists the authorization code.
// Consent continuation can skip postLogin, so check the actual stored value.
export async function beforeVerification(db: Database, value: string, createdAt: Date) {
  let raw: unknown;
  try {
    raw = JSON.parse(value);
  } catch {
    return;
  }
  if ((raw as { type?: unknown } | null)?.type !== "authorization_code") return;
  const ctx = authorization.getStore();
  const parsed = issuedValue.safeParse(raw);
  if (!ctx || !parsed.success) return false;
  const { userId, sessionId, referenceId, query: stored } = parsed.data;
  const query = signedFields(ctx.params);
  const expected = { ...query, scope: ctx.grantedScope ?? query.scope };
  const requestHash = fingerprint(expected);
  if (requestHash !== fingerprint(parseStored(stored))) return false;
  const issued = await db.transaction(async (tx) => {
    const current = await currentTransaction(
      tx,
      { userId, sessionId, clientId: query.client_id },
      { id: ctx.id, nonce: query.nonce, query },
    );
    if (
      !current ||
      reference(current.flow) !== referenceId ||
      current.flow.state !== (ctx.accepting ? "consenting" : "verified")
    )
      return false;
    await record(tx, {
      action: "app.access",
      actor: userId,
      target: query.client_id,
      decision: "allowed",
      reason: "applied",
    });
    if (ctx.accepting)
      await record(tx, {
        action: "consent.allow",
        actor: userId,
        target: query.client_id,
        decision: "allowed",
        reason: "applied",
      });
    await tx
      .update(pending)
      .set({ state: "code_issued", requestHash })
      .where(eq(pending.id, ctx.id));
    return true;
  });
  if (!issued) return false;
  ctx.issued = { userId, sessionId, clientId: query.client_id };
  // Allow time for a first sign-in and explicit consent. The exchange window
  // starts only when a single-use code is created and is always <= 60s.
  return { data: { expiresAt: new Date(Math.min(createdAt.getTime(), Date.now()) + 60_000) } };
}

// Provider persistence and the before-hook are separate writes. Never
// deliver a code if a revocation committed while the provider was saving it.
export async function canDeliver(db: Database, ctx: Context) {
  const actor = ctx.issued;
  if (!actor) return false;
  const query = signedFields(ctx.params);
  // Issuance atomically rebinds the original transaction to the exact approved scope.
  if (ctx.grantedScope) query.scope = ctx.grantedScope;
  const current = await db.transaction((tx) =>
    currentTransaction(tx, actor, {
      id: ctx.id,
      nonce: query.nonce,
      query,
    }),
  );
  return current?.flow.state === "code_issued";
}

// Better Auth 1.7.31 calls this after client authentication, PKCE and one-time
// consumption, but before creating any tokens. Never derive identity from form fields.
export function beforeIssuance(
  operation?: Write,
  apps: Catalog = {},
): NonNullable<OAuthOptions<string[]>["customTokenResponseFields"]> {
  return async ({ grantType, user, verificationValue }) => {
    const invalidGrant = () =>
      new APIError("BAD_REQUEST", {
        error: "invalid_grant",
        error_description: "Authorization is no longer valid",
      });
    const parsed = issuedValue.safeParse(verificationValue);
    if (
      !operation ||
      grantType !== "authorization_code" ||
      !parsed.success ||
      user?.id !== parsed.data.userId
    )
      throw invalidGrant();
    const { userId, sessionId, referenceId } = parsed.data;
    const { tx } = operation;
    const query = parseStored(parsed.data.query);
    const current = await currentTransaction(
      tx,
      { userId, sessionId, clientId: query.client_id },
      { nonce: query.nonce, query },
      undefined,
      apps,
    );
    if (current?.flow.state !== "code_issued" || reference(current.flow) !== referenceId)
      throw invalidGrant();
    await operation.beginIssuance(current.flow.id);
    await tx.update(pending).set({ state: "redeemed" }).where(eq(pending.id, current.flow.id));
    await issuingTransaction.set(current.flow.id);
    return {};
  };
}

// The provider extracts this payload from the validated access token. A
// session deleted by an administrator may have left a null foreign key.
export function userInfoClaims(
  db: Database,
  apps: Catalog = {},
): NonNullable<OAuthOptions<string[]>["customUserInfoClaims"]> {
  return async ({ user, scopes, jwt }) => {
    const unauthorized = () => new APIError("UNAUTHORIZED", { error: "invalid_token" });
    const clientId = jwt.client_id;
    const sessionId = jwt.sid;
    const id = tokenTransaction();
    if (
      !id ||
      jwt.sub !== user.id ||
      typeof sessionId !== "string" ||
      typeof clientId !== "string" ||
      jwt.azp !== clientId ||
      typeof jwt.exp !== "number" ||
      jwt.exp * 1000 <= Date.now()
    )
      throw unauthorized();
    const current = await db.transaction(async (tx) => {
      const access = await eligible(
        tx,
        { userId: user.id, clientId, sessionId },
        undefined,
        apps,
        "granted",
      );
      if (!access) return;
      const [flow] = await tx
        .select()
        .from(pending)
        .where(
          and(
            eq(pending.id, id),
            eq(pending.userId, user.id),
            eq(pending.clientId, clientId),
            eq(pending.sessionId, sessionId),
          ),
        )
        .for("share");
      if (
        !flow ||
        (flow.state !== "redeemed" && flow.state !== "admitted") ||
        reference(flow) !== reference(access) ||
        (access.proofRequired && !flow.verifiedAt) ||
        access.sessionExpiresAt.getTime() <= Date.now()
      )
        return;
      return access;
    });
    if (!current || jwt.exp * 1000 <= Date.now()) throw unauthorized();
    const profile =
      scopes.includes("profile") && "username" in user && typeof user.username === "string"
        ? { preferred_username: user.username }
        : {};
    if (!scopes.includes("groups")) return profile;
    if (current.purpose !== "admin" || !current.requiredGroup) throw unauthorized();
    return { ...profile, groups: [current.requiredGroup] };
  };
}
