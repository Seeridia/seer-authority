import { APIError } from "better-auth/api";
import { symmetricDecrypt } from "better-auth/crypto";
import { eq, lt } from "drizzle-orm";
import { Secret, TOTP } from "otpauth";
import { loginVersion, type Tx } from "../access/eligibility";
import { currentTransaction } from "../access/transaction";
import type { Database } from "../db";
import { twoFactor } from "../db/auth-schema";
import { factorCounter, pending, principal } from "../db/schema";
import { authorization } from "../provider/authorization";
import { signedFields } from "../provider/request";

export type Decision = "accepted" | "invalid" | "limited";

// Principal first, then the authenticator. Both locks stay held through the
// provider call, the monotonic counter and the business failure budget.
export async function factorWindow(tx: Tx, userId: string) {
  const [account] = await tx
    .select()
    .from(principal)
    .where(eq(principal.userId, userId))
    .for("update");
  if (!account || account.disabled) return;
  const factors = await tx
    .select({
      id: twoFactor.id,
      secret: twoFactor.secret,
      verified: twoFactor.verified,
      lockedUntil: twoFactor.lockedUntil,
    })
    .from(twoFactor)
    .where(eq(twoFactor.userId, userId))
    .for("update");
  const factor = factors[0];
  if (factors.length !== 1 || !factor?.verified) return;
  const now = new Date();
  const limited = !!(
    (account.retryAt && account.retryAt > now) ||
    (factor.lockedUntil && factor.lockedUntil > now)
  );
  return { account, factor, limited, now };
}

type Window = NonNullable<Awaited<ReturnType<typeof factorWindow>>>;

export async function recordFailure(tx: Tx, window: Window): Promise<Decision> {
  if (window.limited) return "limited";
  const failures = window.account.challengeFailures + 1;
  const limited = failures >= 5;
  await tx
    .update(principal)
    .set({
      challengeFailures: limited ? 0 : failures,
      retryAt: limited ? new Date(window.now.getTime() + 60_000) : null,
    })
    .where(eq(principal.userId, window.account.userId));
  return limited ? "limited" : "invalid";
}

// The provider owns the encrypted factor. OTPAuth identifies the matched step
// so a login and a concurrent step-up cannot consume it twice.
export async function verifyStep(
  tx: Tx,
  key: string,
  userId: string,
  code: string,
): Promise<Decision> {
  const window = await factorWindow(tx, userId);
  return window ? verifyOtp(tx, key, window, code) : "invalid";
}

export async function verifyOtp(
  tx: Tx,
  key: string,
  window: Window,
  code: string,
): Promise<Decision> {
  if (window.limited) return "limited";
  const { factor } = window;
  const text = await symmetricDecrypt({ key, data: factor.secret });
  const secret = text.startsWith("base32:")
    ? Secret.fromBase32(text.slice(7))
    : Secret.fromUTF8(text);
  const totp = new TOTP({ secret, digits: 6, period: 30 });
  const timestamp = Date.now();
  const delta = totp.validate({ token: code, timestamp, window: 1 });
  if (delta === null) return recordFailure(tx, window);
  const lastStep = totp.counter({ timestamp }) + delta;
  const accepted = await tx
    .insert(factorCounter)
    .values({ factorId: factor.id, lastStep })
    .onConflictDoUpdate({
      target: factorCounter.factorId,
      set: { lastStep },
      setWhere: lt(factorCounter.lastStep, lastStep),
    })
    .returning({ id: factorCounter.factorId });
  if (accepted.length !== 1) return recordFailure(tx, window);
  return recordSuccess(tx, window);
}

export async function recordSuccess(tx: Tx, { account }: Window): Promise<Decision> {
  if (account.challengeFailures || account.retryAt) {
    await tx
      .update(principal)
      .set({ challengeFailures: 0, retryAt: null })
      .where(eq(principal.userId, account.userId));
  }
  return "accepted";
}

export async function claimStep(tx: Tx, key: string, userId: string, code: string) {
  return (await verifyStep(tx, key, userId, code)) === "accepted";
}

export async function allowNewSession(db: Database, key: string, userId: string, code: unknown) {
  const ctx = authorization.getStore();
  if (!ctx) return; // In-process account provisioning only. No public sign-up endpoint.
  const allowed = await db.transaction(async (tx) => {
    const version = await loginVersion(tx, userId, signedFields(ctx.params).client_id);
    if (!version) return false;
    if (!ctx.nativeChallenge) {
      ctx.snapshot = { userId, version };
      return true;
    }
    if (ctx.snapshot?.userId !== userId || ctx.snapshot.version !== version) return false;
    let decision: Decision;
    if (ctx.verifyKey) decision = await ctx.verifyKey(tx, userId);
    else if (typeof code === "string") decision = await verifyStep(tx, key, userId, code);
    else return false;
    if (ctx.verifyKey && decision !== "accepted") ctx.challengeFailed = true;
    if (decision === "limited") ctx.throttled = true;
    return decision === "accepted";
  });
  if (!allowed) {
    ctx.denied = true;
    // A native challenge has already spent its provider ticket. Returning
    // false would turn a replay into FAILED_TO_CREATE_SESSION (500) and roll
    // the failure budget back. Mark the refusal as a terminal client error.
    if (ctx.nativeChallenge) throw new APIError("UNAUTHORIZED");
    return false;
  }
  if (ctx.nativeChallenge) ctx.authenticatedFactor = userId;
}

export async function proveStepUp(
  db: Database,
  key: string,
  userId: string,
  sessionId: string,
  code: string | undefined,
) {
  const ctx = authorization.getStore();
  if (!ctx) return false;
  const fields = signedFields(ctx.params);
  const result = await db.transaction(async (tx) => {
    const current = await currentTransaction(
      tx,
      { userId, sessionId, clientId: fields.client_id },
      { id: ctx.id, nonce: fields.nonce, query: fields },
    );
    if (current?.flow.state !== "pending" || !current.access.proofRequired) return false;
    const { now } = current;
    const decision = ctx.verifyKey
      ? await ctx.verifyKey(tx, userId, sessionId)
      : code
        ? await verifyStep(tx, key, userId, code)
        : "invalid";
    if (decision !== "accepted") {
      ctx.challengeFailed = true;
      ctx.throttled = decision === "limited";
      return false;
    }
    await tx
      .update(pending)
      .set({ state: "verified", verifiedAt: now })
      .where(eq(pending.id, ctx.id));
    return true;
  });
  if (result) ctx.authenticatedFactor = userId;
  return result;
}
