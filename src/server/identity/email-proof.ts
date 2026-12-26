import { and, eq, gt } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { verification } from "../db/auth-schema";
import {
  type Device,
  githubProofCookie,
  type Identity,
  type Member,
  proofCookie,
  putProof,
} from "./common";
import { proofId } from "./proof-state";
import { hasCredential } from "./security";

const binding = (actor: Member, device: string) => ({
  device,
  userId: actor.member.id,
  version: actor.p.securityVersion,
});

// A fresh email login can bootstrap a first credential on this device only.
// Existing passwords and pending email changes always require their own proof.
export async function rememberEmail(tx: Tx, key: string, actor: Member, device: string) {
  if (!actor.member.emailVerified || (await hasCredential(tx, actor.member.id))) return;
  const proof = await putProof(tx, key, "email-recent", device, binding(actor, device), 300_000);
  // Reuse the existing host-only setup cookie slot. The verifier also checks
  // the method-specific proof namespace, so the two proofs cannot substitute
  // for one another. A session cookie alone cannot bootstrap a credential.
  return proofCookie(githubProofCookie, proof.token, 300);
}

export async function recentEmail(tx: Tx, app: Identity, actor: Device) {
  if (
    !app.settings.mailer ||
    !actor.githubProofHash ||
    !actor.member.emailVerified ||
    (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date())
  )
    return false;
  const [row] = await tx
    .select({ id: verification.id })
    .from(verification)
    .where(
      and(
        eq(verification.id, proofId(app.settings.secret, "email-recent", actor.device.id)),
        eq(verification.identifier, `seer.email-recent.${actor.githubProofHash}`),
        eq(verification.value, JSON.stringify(binding(actor, actor.device.id))),
        gt(verification.expiresAt, new Date()),
      ),
    );
  return !!row && !(await hasCredential(tx, actor.member.id));
}
