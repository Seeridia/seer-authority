import { and, eq } from "drizzle-orm";
import { type Catalog, registeredPolicy } from "../admin/catalog";
import { clientFields, protocolFields, validProtocol } from "../admin/client-record";
import type { Database } from "../db";
import { oauthClient, session, twoFactor, user } from "../db/auth-schema";
import { clientPolicy, grantVersion, principal } from "../db/schema";
import { usableIdentity } from "../identity/address";
import { groupsOf, membershipAllows, published } from "./rules";

export type Tx = Parameters<Parameters<Database["transaction"]>[0]>[0];
export type Actor = { userId: string; sessionId: string; clientId: string };

async function policy(tx: Tx, userId: string, clientId: string, apps?: Catalog) {
  const [app] = await tx
    .select({
      ...clientFields,
      ...protocolFields,
      disabled: oauthClient.disabled,
      policyVersion: clientPolicy.version,
    })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
    .where(eq(clientPolicy.clientId, clientId))
    .for("share");
  if (!app?.enabled || app.disabled !== false || !validProtocol(app)) return;
  // Inner login hooks already run behind validateRequest. Token, UserInfo
  // and admission entry points always provide the current manifest, even {}.
  if ((apps || app.registration !== null) && !registeredPolicy(apps ?? {}, app)) return;
  const [version] = await tx
    .select()
    .from(grantVersion)
    .where(and(eq(grantVersion.userId, userId), eq(grantVersion.clientId, clientId)));
  return {
    privateRequired: app.private,
    policyVersion: app.policyVersion,
    grantVersion: version?.version ?? 1,
    purpose: app.purpose,
    requiredGroup: app.group,
  };
}

// During account recovery twoFactorEnabled stays true while the old factor
// is suspended. No session or authorization may use that intermediate state.
export async function readyFactor(tx: Tx, userId: string) {
  const rows = await tx
    .select({ verified: twoFactor.verified })
    .from(twoFactor)
    .where(eq(twoFactor.userId, userId))
    .for("share");
  return rows.length === 1 && rows[0]?.verified === true;
}

// The native password plugin creates, then discards, a temporary session
// before requesting TOTP. Bind that interval before the final sid exists.
export async function loginVersion(tx: Tx, userId: string, clientId: string) {
  const [account] = await tx
    .select()
    .from(principal)
    .where(eq(principal.userId, userId))
    .for("update");
  if (
    !account ||
    account.disabled ||
    (account.emailChangeUntil && account.emailChangeUntil > new Date())
  )
    return;
  const [member] = await tx
    .select({ enabled: user.twoFactorEnabled })
    .from(user)
    .where(eq(user.id, userId));
  if (!member || (member.enabled && !(await readyFactor(tx, userId)))) return;
  const app = await policy(tx, userId, clientId);
  if (app) return reference({ ...app, securityVersion: account.securityVersion });
}

// Decisions and revocations serialize on the account. The shared lock on
// policy/session prevents a concurrent disable or logout during a decision.
export async function eligible(tx: Tx, actor: Actor, clock = () => new Date(), apps?: Catalog) {
  const { userId, clientId, sessionId } = actor;
  const [account] = await tx
    .select()
    .from(principal)
    .where(eq(principal.userId, userId))
    .for("update");
  if (
    !account ||
    account.disabled ||
    (account.emailChangeUntil && account.emailChangeUntil > clock())
  )
    return;
  const [current] = await tx
    .select({
      id: user.id,
      emailVerified: user.emailVerified,
      mfa: user.twoFactorEnabled,
      email: user.email,
      expiresAt: session.expiresAt,
    })
    .from(user)
    .innerJoin(session, eq(session.userId, user.id))
    .where(and(eq(user.id, userId), eq(session.id, sessionId)))
    .for("share");
  if (
    !current ||
    !(await usableIdentity(tx, current)) ||
    (current.mfa && !(await readyFactor(tx, userId)))
  )
    return;
  const app = await policy(tx, userId, clientId, apps);
  if (!app) return;
  const { book } = await published(tx);
  const configured = book.apps.find((a) => a.clientId === clientId);
  if (!configured) return;
  const managed = app.purpose !== "reader";
  const proofRequired = managed || configured.mfa;
  const privateRequired = app.privateRequired || configured.privateNetwork;
  if ((proofRequired && !current.mfa) || (managed && !current.emailVerified)) return;
  if (
    !membershipAllows(
      book,
      {
        id: clientId,
        group: app.requiredGroup,
        private: privateRequired,
        name: "",
        enabled: true,
        redirects: [],
        managed,
      },
      userId,
      await groupsOf(tx, userId),
    )
  )
    return;
  // A blocked statement can outlive the session while waiting for a policy lock.
  if (current.expiresAt <= clock()) return;
  return {
    ...actor,
    ...app,
    proofRequired,
    privateRequired,
    minutes: configured.minutes,
    securityVersion: account.securityVersion,
    sessionExpiresAt: current.expiresAt,
  };
}

export type Eligibility = NonNullable<Awaited<ReturnType<typeof eligible>>>;
export function reference(
  row: Pick<Eligibility, "securityVersion" | "policyVersion" | "grantVersion">,
) {
  return [row.securityVersion, row.policyVersion, row.grantVersion].join(".");
}
