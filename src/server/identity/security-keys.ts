import { generateRegistrationOptions, verifyRegistrationResponse } from "@simplewebauthn/server";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { record } from "../admin/audit";
import { passkey } from "../db/auth-schema";
import {
  securityKey,
  verificationMethods,
  verificationPreference,
} from "../db/verification-schema";
import {
  allowAttempts,
  consumeProof,
  currentMember,
  type Device,
  denied,
  type Identity,
  limited,
  putProof,
  random,
  rejected,
  reply,
  secretToken,
} from "./common";
import { factorChanged, protectedChange, sensitiveFields } from "./security";
import { factorWindow } from "./totp";
import {
  browserCredential,
  oneFactor,
  validClientContext,
  verificationStatus,
} from "./verification";

const maxKeys = 10;
const name = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{C}]+$/u);
const start = z.strictObject({ ...sensitiveFields, name }).refine(oneFactor);
const remove = z.strictObject({ ...sensitiveFields, id: secretToken }).refine(oneFactor);
const preference = z
  .strictObject({
    ...sensitiveFields,
    preference: z.enum(["Default", ...verificationMethods]),
  })
  .refine(oneFactor);
const purpose = "security-key-register";
const enrollment = z.strictObject({
  userId: z.string(),
  device: z.string(),
  version: z.int(),
  factorId: z.string(),
  name,
  challenge: secretToken,
  userHandle: secretToken,
});
const finish = z.strictObject({
  id: secretToken,
  response: browserCredential
    .extend({
      response: z.object({
        clientDataJSON: z.string().regex(/^[\w-]{1,4096}$/),
        attestationObject: z.string().regex(/^[\w-]{1,24576}$/),
      }),
    })
    .optional(),
});
const audit = (tx: Tx, userId: string, action: string) =>
  record(tx, { actor: userId, target: userId, action, decision: "allowed", reason: "applied" });

async function beginRegistration(tx: Tx, app: Identity, actor: Device, name: string) {
  const userId = actor.member.id;
  const window = await factorWindow(tx, userId);
  if (!window || window.limited) return denied();
  const keys = await tx
    .select({ id: securityKey.credentialId })
    .from(securityKey)
    .where(eq(securityKey.userId, userId));
  if (keys.length >= maxKeys) return rejected(409, "key_limit");
  const primary = await tx
    .select({ id: passkey.credentialID })
    .from(passkey)
    .where(eq(passkey.userId, userId));
  const userHandle = random();
  const options = await generateRegistrationOptions({
    rpName: "SEER Authority",
    rpID: new URL(app.settings.origin).hostname,
    userID: Buffer.from(userHandle, "base64url"),
    userName: actor.member.username ?? actor.member.name,
    userDisplayName: actor.member.name,
    timeout: 180_000,
    attestationType: "none",
    authenticatorSelection: {
      authenticatorAttachment: "cross-platform",
      residentKey: "discouraged",
      userVerification: "required",
    },
    preferredAuthenticatorType: "securityKey",
    excludeCredentials: [...keys, ...primary],
  });
  const proof = await putProof(
    tx,
    app.settings.secret,
    purpose,
    userId,
    {
      userId,
      device: actor.device.id,
      version: actor.p.securityVersion,
      factorId: window.factor.id,
      name,
      challenge: options.challenge,
      userHandle,
    },
    180_000,
  );
  return reply(200, { id: proof.token, options });
}

async function completeRegistration(app: Identity, req: Request, raw: unknown, abandon: boolean) {
  const input = finish.safeParse(raw);
  if (!input.success || (input.data.response === undefined) !== abandon) return rejected();
  const { id, response } = input.data;
  const session = await app.auth.api.getSession({ headers: req.headers });
  if (!session) return denied();
  if (!(await allowAttempts(app, req, "key-enroll", session.user.id, 8))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = await currentMember(tx, app, req.headers);
    if (!actor?.member.twoFactorEnabled || actor.device.id !== session.session.id) return denied();
    const userId = actor.member.id;
    const issued = await consumeProof(tx, purpose, id, enrollment);
    const window = await factorWindow(tx, userId);
    if (
      !issued ||
      !window ||
      window.limited ||
      issued.data.userId !== userId ||
      issued.data.device !== actor.device.id ||
      issued.data.version !== actor.p.securityVersion ||
      issued.data.factorId !== window.factor.id ||
      (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date())
    )
      return denied();
    if (!response) return reply(200);
    if (!validClientContext(response.response.clientDataJSON)) return denied();
    const result = await verifyRegistrationResponse({
      response,
      expectedChallenge: issued.data.challenge,
      expectedOrigin: app.settings.origin,
      expectedRPID: new URL(app.settings.origin).hostname,
      requireUserVerification: true,
      requireUserPresence: true,
    }).catch(() => undefined);
    if (
      !result?.verified ||
      result.registrationInfo.credentialDeviceType !== "singleDevice" ||
      result.registrationInfo.credential.id !== response.id ||
      issued.expiresAt <= new Date()
    )
      return denied();
    const { credential } = result.registrationInfo;
    const [primary] = await tx
      .select({ id: passkey.id })
      .from(passkey)
      .where(eq(passkey.credentialID, credential.id));
    if (primary) return rejected(409, "key_exists");
    const [added] = await tx
      .insert(securityKey)
      .values({
        id: random(),
        userId,
        credentialId: credential.id,
        publicKey: Buffer.from(credential.publicKey).toString("base64url"),
        counter: credential.counter,
        userHandle: issued.data.userHandle,
        name: issued.data.name,
      })
      .onConflictDoNothing()
      .returning({ id: securityKey.id });
    if (!added) return rejected(409, "key_exists");
    await factorChanged(tx, app, actor);
    await audit(tx, userId, "security-key.add");
    return reply(200);
  });
}

export async function securityKeyRequest(
  app: Identity,
  req: Request,
  action: string,
  raw: unknown,
) {
  if (action === "factor/register" || action === "factor/register-cancel")
    return completeRegistration(app, req, raw, action === "factor/register-cancel");
  const schema =
    action === "factor/register-options"
      ? start
      : action === "factor/remove"
        ? remove
        : action === "factor/preference"
          ? preference
          : undefined;
  if (!schema) return rejected(404);
  const input = schema.safeParse(raw);
  if (!input.success) return rejected();
  const data = input.data;
  return protectedChange(app, req, raw, data, async (tx, actor) => {
    if (!actor.member.twoFactorEnabled || !actor.member.emailVerified) return denied();
    if ("name" in data) return beginRegistration(tx, app, actor, data.name);
    const userId = actor.member.id;
    const status = await verificationStatus(tx, actor);
    const own = eq(verificationPreference.userId, userId);
    if ("preference" in data) {
      const method = data.preference;
      if (method === "Default") await tx.delete(verificationPreference).where(own);
      else {
        if (!status.methods.includes(method)) return rejected(409, "method_unavailable");
        await tx
          .insert(verificationPreference)
          .values({ userId, method })
          .onConflictDoUpdate({ target: verificationPreference.userId, set: { method } });
      }
      await audit(tx, userId, "verification.preference");
      return reply(200);
    }
    // Hold the account lock through the fallback check, removal and revocation.
    if (!status.methods.includes("OTP") && status.securityKeys.length <= 1)
      return rejected(409, "alternate_required");
    const [removed] = await tx
      .delete(securityKey)
      .where(and(eq(securityKey.userId, userId), eq(securityKey.id, data.id)))
      .returning({ id: securityKey.id });
    if (!removed) return denied();
    if (status.securityKeys.length === 1 && status.preference === "SecurityKey")
      await tx.delete(verificationPreference).where(own);
    await factorChanged(tx, app, actor);
    await audit(tx, userId, "security-key.remove");
    return reply(200);
  });
}
