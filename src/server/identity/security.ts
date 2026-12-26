import { and, eq, gt, isNotNull } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { account, verification } from "../db/auth-schema";
import { githubBound } from "./address";
import {
  allowAttempts,
  currentMember,
  type Device,
  denied,
  githubProofCookie,
  type Identity,
  limited,
  type Member,
  proofCookie,
  proofFields,
  putProof,
  reauthenticate,
} from "./common";
import { recentEmail } from "./email-proof";
import { enqueue } from "./outbox";
import { proofId } from "./proof-state";
import { claimStep } from "./totp";

export const setupFields = { password: proofFields.password.optional(), code: proofFields.code };
type SetupProof = { password?: string; code?: string };

const binding = (device: string, version: number) => ({ device, version });

// Session age alone cannot prove the login method. Only a completed GitHub
// login can set this independent cookie, bound to the device and version.
export async function rememberGithub(tx: Tx, secret: string, actor: Member, device: string) {
  if (await hasCredential(tx, actor.member.id)) return;
  const proof = await putProof(
    tx,
    secret,
    "github-recent",
    actor.member.id,
    binding(device, actor.p.securityVersion),
    300_000,
  );
  return proofCookie(githubProofCookie, proof.token, 300);
}

export async function recentGithub(tx: Tx, app: Identity, actor: Device) {
  const { secret, github } = app.settings;
  const { member, p, device } = actor;
  if (!github || !actor.githubProofHash || (p.emailChangeUntil && p.emailChangeUntil > new Date()))
    return false;
  const [proof] = await tx
    .select({ id: verification.id })
    .from(verification)
    .where(
      and(
        eq(verification.id, proofId(secret, "github-recent", member.id)),
        eq(verification.identifier, `seer.github-recent.${actor.githubProofHash}`),
        eq(verification.value, JSON.stringify(binding(device.id, p.securityVersion))),
        gt(verification.expiresAt, new Date()),
      ),
    );
  return !!proof && (await githubBound(tx, member.id)) && !(await hasCredential(tx, member.id));
}

export async function recentSetup(tx: Tx, app: Identity, actor: Device) {
  return (await recentGithub(tx, app, actor)) || recentEmail(tx, app, actor);
}

export async function reauthenticateSetup(tx: Tx, app: Identity, actor: Device, proof: SetupProof) {
  if (proof.password !== undefined)
    return reauthenticate(tx, app, actor, { password: proof.password, code: proof.code });
  if (!(await recentSetup(tx, app, actor))) return false;
  return (
    !actor.member.twoFactorEnabled ||
    !!(proof.code && (await claimStep(tx, app.settings.secret, actor.member.id, proof.code)))
  );
}

type Change = (tx: Tx, actor: Device) => Promise<Response>;
export async function protectedChange(
  app: Identity,
  req: Request,
  proof: SetupProof,
  update: Change,
) {
  const session = await app.auth.api.getSession({ headers: req.headers });
  if (!session) return denied();
  if (!(await allowAttempts(app, req, "security", session.user.id, 8))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = await currentMember(tx, app, req.headers);
    if (
      !actor ||
      actor.device.id !== session.session.id ||
      (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date()) ||
      !(await reauthenticateSetup(tx, app, actor, proof))
    )
      return denied();
    return update(tx, actor);
  });
}

// A password cannot be removed. Provider links and passkeys can be.
export async function hasCredential(tx: Tx, userId: string) {
  const credentials = await tx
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
  return credentials.length === 1;
}

export async function factorChanged(tx: Tx, app: Identity, actor: Device, keep = true) {
  await retireIdentity(
    tx,
    app.settings.secret,
    actor.member.id,
    keep ? actor.device.id : undefined,
  );
  await enqueue(tx, app.settings.secret, { kind: "factor-changed", to: actor.member.email });
}
