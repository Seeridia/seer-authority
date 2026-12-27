import { randomBytes, timingSafeEqual } from "node:crypto";
import { APIError } from "better-auth/api";
import { and, eq } from "drizzle-orm";
import QRCode from "qrcode";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { selfEvent } from "../admin/audit";
import { twoFactor } from "../db/auth-schema";
import { flowId } from "../provider/browser-step";
import {
  allowAttempts,
  consumeProof,
  cookieValue,
  currentMember,
  denied,
  findIdentity,
  type Identity,
  inspectProof,
  invalidLogin,
  keyed,
  limited,
  lockMember,
  loginIdentifier,
  type Member,
  matchesPassword,
  phrase,
  proofCookie,
  proofFields,
  putProof,
  rejected,
  reply,
  secretToken,
} from "./common";
import { enqueue } from "./outbox";
import { privateHeaders, spendBackup } from "./private-session";
import { factorChanged, protectedChange, sensitiveFields, setupFields } from "./security";
import { securityKeyRequest } from "./security-keys";
import { claimStep } from "./totp";
import { verificationRequest } from "./verification-endpoint";

const recoveryLogin = {
  identifier: loginIdentifier,
  password: proofFields.password,
};
const recovery = z.strictObject({
  ...recoveryLogin,
  backupCode: z.string().trim().min(1).max(128),
  continuationCode: secretToken.optional(),
});
const resumption = z.strictObject({ ...recoveryLogin, continuationCode: secretToken });
const candidate = z.strictObject({
  id: z.string(),
  secret: z.string(),
  backupCodes: z.string(),
});
const setup = z.strictObject({
  id: flowId,
  userId: z.string(),
  version: z.number().int(),
  device: z.string().nullable(),
  candidate,
});
const cookieName = (id: string) => `__Host-seer.enroll.${id}`;
const lifetime = 300_000;

// Generate the replacement with Better Auth inside a savepoint. The active
// authenticator, its counter and its backup codes remain untouched on cancel.
// Only the provider's encrypted columns are staged outside the savepoint.
async function generate(tx: Tx, app: Identity, userId: string, password: string) {
  const discard = new Error("Discard provisional enrollment");
  let generated: { row: z.infer<typeof candidate>; totpURI: string } | undefined;
  try {
    await tx.transaction(async (draft) => {
      await draft.delete(twoFactor).where(eq(twoFactor.userId, userId));
      const auth = app.scoped(draft);
      const result = await auth.api.enableTwoFactor({
        headers: await privateHeaders(auth, userId),
        body: { password },
      });
      if (result.method !== "totp") throw new Error("TOTP required");
      const [row] = await draft
        .select({ id: twoFactor.id, secret: twoFactor.secret, backupCodes: twoFactor.backupCodes })
        .from(twoFactor)
        .where(and(eq(twoFactor.userId, userId), eq(twoFactor.verified, false)));
      if (!row) throw new Error("Missing factor");
      generated = { row, totpURI: result.totpURI };
      throw discard;
    });
  } catch (error) {
    if (error !== discard) throw error;
  }
  if (!generated) throw new Error("No staged factor");
  return generated;
}

async function stage(
  tx: Tx,
  app: Identity,
  actor: Member,
  password: string,
  device: string | null,
) {
  const userId = actor.member.id;
  const { row, totpURI } = await generate(tx, app, userId, password);
  const qr = await QRCode.toDataURL(totpURI, { width: 240, margin: 4 });
  const version = actor.p.securityVersion + (device === null ? 1 : 0);
  const id = randomBytes(18).toString("base64url");
  const proof = await putProof(
    tx,
    app.settings.secret,
    "enroll",
    userId,
    { id, userId, version, device, candidate: row },
    lifetime,
  );
  return reply(
    200,
    { id, totpURI, qr, expiresAt: proof.expiresAt.getTime() },
    new Headers({ "set-cookie": proofCookie(cookieName(id), proof.token, lifetime / 1000) }),
  );
}

// No credential is spent until the browser confirms it saved this separate
// continuation. Throw through the transaction to undo Better Auth's trial
// redemption, including the temporary session and any provider-side writes.
class SaveContinuation extends Error {
  constructor(readonly credential: string) {
    super("Save recovery continuation");
  }
}

async function recover(app: Identity, req: Request, raw: unknown, resume: boolean) {
  const input = (resume ? resumption : recovery).safeParse(raw);
  if (!input.success) return rejected();
  const { identifier, password, continuationCode } = input.data;
  const found = await findIdentity(app.db, identifier);
  if (!(await allowAttempts(app, req, "recovery", found?.id ?? identifier, 5))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = found && (await lockMember(tx, found.id));
    if (
      !(await matchesPassword(tx, app.auth, actor?.member.id, password)) ||
      !actor?.member.twoFactorEnabled ||
      actor.member.email !== found?.email
    )
      return invalidLogin();
    const userId = actor.member.id;
    const factors = await tx
      .select({ id: twoFactor.id, verified: twoFactor.verified })
      .from(twoFactor)
      .where(eq(twoFactor.userId, userId))
      .for("update");
    const factor = factors[0];
    if (factors.length !== 1 || !factor) return invalidLogin();
    // Tied to this lost factor, not to the password. A reset still requires
    // the saved credential. Replacing the factor invalidates it for good.
    const continuation = keyed(
      app.settings.secret,
      JSON.stringify(["seer.factor.resume.v1", userId, actor.member.email, factor.id]),
    );
    if (
      continuationCode &&
      !timingSafeEqual(Buffer.from(continuationCode), Buffer.from(continuation))
    )
      return invalidLogin();
    const auth = app.scoped(tx);
    const count = async () =>
      (await auth.api.viewBackupCodes({ body: { userId } })).backupCodes.length;
    if ("backupCode" in input.data) {
      await spendBackup(tx, auth, userId, input.data.backupCode);
      if ((await count()) === 0 && !continuationCode) throw new SaveContinuation(continuation);
    } else if (!continuationCode || factor.verified !== false || (await count()) !== 0)
      return invalidLogin();
    // Keep MFA mandatory until a new authenticator has been verified.
    await tx.update(twoFactor).set({ verified: false }).where(eq(twoFactor.userId, userId));
    await retireIdentity(tx, app.settings.secret, userId);
    await enqueue(tx, app.settings.secret, { kind: "factor-changed", to: actor.member.email });
    await selfEvent(tx, userId, "account.recovery");
    return stage(tx, app, actor, password, null);
  });
}

const confirmation = z.strictObject({ id: flowId, code: z.string().regex(/^\d{6}$/) });
const cancellation = z.strictObject({ id: flowId });

async function finish(app: Identity, req: Request, raw: unknown, cancel: boolean) {
  const input = (cancel ? cancellation : confirmation).safeParse(raw);
  if (!input.success) return rejected();
  const { id } = input.data;
  const code =
    "code" in input.data && typeof input.data.code === "string" ? input.data.code : undefined;
  if (!cancel && !code) return rejected();
  const token = cookieValue(req.headers, cookieName(id));
  if (!token || !secretToken.safeParse(token).success) return rejected();
  const preview = await inspectProof(app.db, "enroll", token, setup);
  if (!preview || preview.data.id !== id) return rejected();
  const { userId, device } = preview.data;
  if (!cancel && !(await allowAttempts(app, req, "enroll", userId, 5))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = await lockMember(tx, userId);
    if (!actor || actor.p.securityVersion !== preview.data.version) return denied();
    if (device !== null) {
      const owner = await currentMember(tx, app, req.headers);
      if (owner?.device.id !== device || owner.member.id !== userId) return denied();
    } else if (!actor.member.twoFactorEnabled) return denied();
    const proof = await consumeProof(tx, "enroll", token, setup);
    if (
      !proof ||
      proof.data.id !== id ||
      proof.data.userId !== userId ||
      proof.data.device !== device ||
      proof.data.version !== actor.p.securityVersion
    )
      return rejected();
    const clear = new Headers({ "set-cookie": proofCookie(cookieName(id), "") });
    if (!code) return reply(200, { ok: true }, clear);
    const auth = app.scoped(tx);
    await tx.delete(twoFactor).where(eq(twoFactor.userId, userId));
    await tx.insert(twoFactor).values({ ...proof.data.candidate, userId, verified: false });
    // Every failure after swapping the factor must roll back the whole
    // transaction, including Better Auth's transitional session and counter.
    await auth.api.verifyTOTP({ headers: await privateHeaders(auth, userId), body: { code } });
    if (!(await claimStep(tx, app.settings.secret, userId, code))) throw new APIError("FORBIDDEN");
    const { backupCodes } = await auth.api.viewBackupCodes({ body: { userId } });
    await retireIdentity(tx, app.settings.secret, userId);
    await enqueue(tx, app.settings.secret, { kind: "factor-changed", to: actor.member.email });
    await selfEvent(tx, userId, "factor.activate");
    return reply(200, { backupCodes }, clear);
  });
}

export async function factorRequest(app: Identity, req: Request, action: string, raw: unknown) {
  try {
    if (action === "factor/cancel" || action === "factor/confirm")
      return await finish(app, req, raw, action === "factor/cancel");
    if (action === "factor/recover" || action === "factor/resume")
      return await recover(app, req, raw, action === "factor/resume");
    if (action === "change-password") {
      const input = z.strictObject({ ...setupFields, newPassword: phrase }).safeParse(raw);
      if (!input.success || input.data.password === input.data.newPassword) return rejected();
      return await protectedChange(app, req, raw, input.data, async (tx, actor) => {
        const api = app.scoped(tx).api;
        const { password, newPassword } = input.data;
        if (password === undefined) {
          await api.setPassword({ headers: req.headers, body: { newPassword } });
        } else {
          await api.changePassword({
            headers: req.headers,
            body: { currentPassword: password, newPassword },
          });
        }
        await retireIdentity(tx, app.settings.secret, actor.member.id);
        await enqueue(tx, app.settings.secret, {
          kind: "password-changed",
          to: actor.member.email,
        });
        await selfEvent(tx, actor.member.id, "password.change");
        return reply(200);
      });
    }
    if (["factor/status", "factor/methods", "factor/options"].includes(action))
      return await verificationRequest(app, req, action, raw);
    if (action !== "factor/start" && action !== "factor/codes")
      return await securityKeyRequest(app, req, action, raw);
    const input = z.strictObject(sensitiveFields).safeParse(raw);
    if (!input.success) return rejected();
    return await protectedChange(app, req, raw, input.data, async (tx, actor) => {
      if (!actor.member.emailVerified) return denied();
      const password = input.data.password;
      if (action === "factor/start") return stage(tx, app, actor, password, actor.device.id);
      if (!actor.member.twoFactorEnabled) return denied();
      const { backupCodes } = await app
        .scoped(tx)
        .api.generateBackupCodes({ headers: req.headers, body: { password } });
      await factorChanged(tx, app, actor);
      await selfEvent(tx, actor.member.id, "factor.codes");
      return reply(200, { backupCodes });
    });
  } catch (error) {
    if (error instanceof SaveContinuation)
      return reply(202, { continuationCode: error.credential });
    if (error instanceof APIError && error.statusCode < 500)
      return action === "factor/recover" || action === "factor/resume" ? invalidLogin() : denied();
    throw error;
  }
}
