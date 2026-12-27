import { AsyncLocalStorage } from "node:async_hooks";
import {
  generateAuthenticationOptions,
  verifyAuthenticationResponse,
} from "@simplewebauthn/server";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import type { Settings } from "../authority";
import { verification } from "../db/auth-schema";
import {
  securityKey,
  type VerificationMethod,
  verificationPreference,
} from "../db/verification-schema";
import {
  consumeProof,
  denied,
  keyed,
  limited,
  type Member,
  proofFields,
  putProof,
  reply,
  secretToken,
} from "./common";
import { proofId } from "./proof-state";
import type { changeScope } from "./security";
import { type Decision, factorWindow, recordFailure, recordSuccess, verifyOtp } from "./totp";
import { readVerificationSettings } from "./verification-settings";

const encoded = z.string().regex(/^[\w-]+$/);
export const browserCredential = z.object({
  id: encoded.max(1364),
  rawId: encoded.max(1364),
  type: z.literal("public-key"),
  authenticatorAttachment: z.literal("cross-platform").optional(),
  clientExtensionResults: z.object({}),
});
export const securityKeyProof = z.strictObject({
  id: secretToken,
  response: browserCredential.extend({
    response: z.object({
      clientDataJSON: encoded.max(4096),
      authenticatorData: encoded.max(4096),
      signature: encoded.max(2048),
      userHandle: encoded.max(128).optional(),
    }),
  }),
});
export const factorFields = {
  code: proofFields.code,
  securityKey: securityKeyProof.optional(),
};
export type FactorProof = z.infer<typeof factorInput>;
const factorInput = z.strictObject(factorFields);
export const oneFactor = (v: FactorProof) => !!v.code !== !!v.securityKey;
export const queryFactor = z.enum(["methods", "options"]);
type FactorScope = readonly (string | number | null)[] | ReturnType<typeof changeScope>;
type Site = Pick<Settings, "origin" | "secret">;

// Set only by the validated, server-side frame adapter. No forwarded headers
// or JSON fields may select an alternate signing origin or embedding parent.
export const frameVerification = new AsyncLocalStorage<{
  origin: string;
  parent: string;
  flow?: string;
}>();

// Set by the private admin endpoint only after the gateway proof, configured
// console hostname and exact browser Origin have all been checked.
export const adminVerification = new AsyncLocalStorage<string>();

export function validClientContext(clientDataJSON: string) {
  try {
    const data = JSON.parse(Buffer.from(clientDataJSON, "base64url").toString("utf8"));
    const frame = frameVerification.getStore();
    return frame
      ? data.crossOrigin === true && data.topOrigin === frame.parent
      : (data.crossOrigin === false || data.crossOrigin === undefined) &&
          data.topOrigin === undefined;
  } catch {
    return false;
  }
}

export async function verificationStatus(tx: Tx, actor: Member) {
  const userId = actor.member.id;
  const { platformDefault } = await readVerificationSettings(tx);
  const [saved] = await tx
    .select({ method: verificationPreference.method })
    .from(verificationPreference)
    .where(eq(verificationPreference.userId, userId));
  const securityKeys = await tx
    .select({ id: securityKey.id, name: securityKey.name, createdAt: securityKey.createdAt })
    .from(securityKey)
    .where(eq(securityKey.userId, userId))
    .orderBy(desc(securityKey.createdAt));
  const methods: VerificationMethod[] = [];
  const window = actor.member.twoFactorEnabled && (await factorWindow(tx, userId));
  // Recovery suspends the entire second factor until a replacement TOTP
  // is confirmed. A preference must never override a suspension or lockout.
  if (window && !window.limited) {
    methods.push("OTP");
    if (securityKeys.length) methods.push("SecurityKey");
  }
  if ((saved?.method ?? platformDefault) === "SecurityKey") methods.reverse();
  return {
    securityKeys,
    methods,
    preferred: methods[0] ?? null,
    preference: saved?.method ?? ("Default" as const),
    platformDefault,
  };
}

export async function methodsFor(tx: Tx, actor: Member) {
  const { securityKeys: _, ...methods } = await verificationStatus(tx, actor);
  return methods;
}

const challenge = z.strictObject({ binding: secretToken, challenge: secretToken });
const purpose = "security-key";
function bindingFor(
  site: Site,
  userId: string,
  window: NonNullable<Awaited<ReturnType<typeof factorWindow>>>,
  scope: FactorScope,
) {
  const binding = keyed(
    site.secret,
    JSON.stringify([
      purpose,
      site.origin,
      frameVerification.getStore(),
      adminVerification.getStore(),
      userId,
      window.account.securityVersion,
      window.factor.id,
      scope,
    ]),
  );
  // Re-opening the same personal action with edited values must replace its
  // old challenge. Separate login tickets and admin operations can coexist.
  const slot = "deviceId" in scope ? JSON.stringify([userId, scope.deviceId, scope.path]) : binding;
  return { binding, slot };
}

export async function factorQuery(
  tx: Tx,
  site: Site,
  actor: Member,
  action: z.infer<typeof queryFactor>,
  scope: FactorScope,
) {
  if (action === "methods") return reply(200, await methodsFor(tx, actor));
  const userId = actor.member.id;
  const window = actor.member.twoFactorEnabled && (await factorWindow(tx, userId));
  if (!window) return denied();
  if (window.limited) return limited();
  const allowCredentials = await tx
    .select({ id: securityKey.credentialId })
    .from(securityKey)
    .where(eq(securityKey.userId, userId));
  if (!allowCredentials.length) return denied();
  const options = await generateAuthenticationOptions({
    rpID: new URL(site.origin).hostname,
    userVerification: "required",
    allowCredentials,
    timeout: 120_000,
  });
  const { binding, slot } = bindingFor(site, userId, window, scope);
  const { token } = await putProof(
    tx,
    site.secret,
    purpose,
    slot,
    { binding, challenge: options.challenge },
    120_000,
  );
  return reply(200, { id: token, options });
}

export async function verifyFactor(
  tx: Tx,
  site: Site,
  userId: string,
  proof: FactorProof,
  scope: FactorScope,
): Promise<Decision> {
  if (!oneFactor(proof)) return "invalid";
  const window = await factorWindow(tx, userId);
  if (!window) return "invalid";
  if (window.limited) return "limited";
  const { binding, slot } = bindingFor(site, userId, window, scope);
  if (proof.code) {
    const decision = await verifyOtp(tx, site.secret, window, proof.code);
    if (decision === "accepted")
      await tx.delete(verification).where(eq(verification.id, proofId(site.secret, purpose, slot)));
    return decision;
  }
  if (!proof.securityKey) return "invalid";
  const { id, response } = proof.securityKey;
  const issued = await consumeProof(tx, purpose, id, challenge);
  if (
    !issued ||
    issued.data.binding !== binding ||
    !validClientContext(response.response.clientDataJSON)
  )
    return recordFailure(tx, window);
  const [row] = await tx
    .select()
    .from(securityKey)
    .where(and(eq(securityKey.userId, userId), eq(securityKey.credentialId, response.id)))
    .for("update");
  if (!row || (response.response.userHandle && response.response.userHandle !== row.userHandle))
    return recordFailure(tx, window);
  const checked = await verifyAuthenticationResponse({
    response,
    expectedChallenge: issued.data.challenge,
    expectedOrigin:
      frameVerification.getStore()?.origin ?? adminVerification.getStore() ?? site.origin,
    expectedRPID: new URL(site.origin).hostname,
    requireUserVerification: true,
    credential: {
      id: row.credentialId,
      publicKey: Buffer.from(row.publicKey, "base64url"),
      counter: row.counter,
    },
  }).catch(() => undefined);
  if (
    !checked?.verified ||
    checked.authenticationInfo.credentialDeviceType !== "singleDevice" ||
    issued.expiresAt <= new Date()
  )
    return recordFailure(tx, window);
  await tx
    .update(securityKey)
    .set({ counter: checked.authenticationInfo.newCounter })
    .where(eq(securityKey.id, row.id));
  return recordSuccess(tx, window);
}
