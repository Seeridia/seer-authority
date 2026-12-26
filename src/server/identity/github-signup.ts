import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { z } from "zod";
import { loginVersion, readyFactor, type Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { selfEvent } from "../admin/audit";
import { user } from "../db/auth-schema";
import { principal } from "../db/schema";
import { flowId } from "../provider/browser-step";
import { githubBound, placeholderEmail } from "./address";
import {
  allowAttempts,
  denied,
  findIdentity,
  type Identity,
  limited,
  lockMember,
  rejected,
  reply,
  username,
} from "./common";
import { attachGithub, clearSignup, pendingSignup, spendSignup } from "./github-pending";
import { afterFirstFactor, issue, loginStep } from "./login";
import { enqueue } from "./outbox";

const ticketFields = z.strictObject({ ticket: flowId });
const signupFields = ticketFields.extend({ username });
const invalid = () => rejected(400, "invalid_link");
type Pending = NonNullable<Awaited<ReturnType<typeof pendingSignup>>>;

async function create(tx: Tx, app: Identity, req: Request, pending: Pending, handle: string) {
  const { subject } = pending.data;
  if (pending.data.account) return invalid();
  // Share the namespace lock with verified email registrations. A collision
  // may be retried with another handle within the same original deadline.
  await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${handle}, 0))`);
  if (await findIdentity(tx, handle)) return rejected(409, "username_unavailable");
  if (!(await spendSignup(tx, pending))) return invalid();
  const id = randomUUID();
  const [created] = await tx
    .insert(user)
    .values({
      id,
      username: handle,
      displayUsername: handle,
      name: handle,
      email: placeholderEmail(id),
      emailVerified: false,
    })
    .onConflictDoNothing()
    .returning({ id: user.id });
  if (!created) throw rejected(409, "username_unavailable");
  await tx.insert(principal).values({ userId: id });
  await selfEvent(tx, id, "account.register");
  if (!(await attachGithub(tx, id, subject))) throw invalid();
  const actor = await lockMember(tx, id);
  if (!actor) throw denied();
  return afterFirstFactor(tx, app, actor, req, "github", pending.data);
}

async function resolve(
  tx: Tx,
  app: Identity,
  req: Request,
  action: string,
  pending: Pending,
  handle?: string,
) {
  const { id, flow, previous, login, account, subject } = pending.data;
  if (action === "github/cancel") {
    if (!(await spendSignup(tx, pending))) return invalid();
    return reply(200, { location: flow ? `/sign-in?flow=${flow}` : "/sign-in" });
  }
  const bound = flow ? await loginStep(tx, app, req.headers, flow) : undefined;
  if (flow && !bound) return rejected(403, "expired_flow");
  if (handle) return create(tx, app, req, pending, handle);
  if (!account)
    return action === "github/pending" ? reply(200, { login, account: null }) : invalid();

  const { userId, version, verified, policy, method } = account;
  const actor = await lockMember(tx, userId);
  if (
    !actor?.member.emailVerified ||
    actor.p.securityVersion !== version ||
    (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date()) ||
    !!actor.member.twoFactorEnabled !== verified ||
    (verified && !(await readyFactor(tx, userId))) ||
    (await githubBound(tx, userId))
  )
    return invalid();
  if (bound && (!policy || policy !== (await loginVersion(tx, userId, bound.clientId))))
    return rejected(403, "expired_flow");
  if (action === "github/pending") {
    const { name, username, email } = actor.member;
    return reply(200, {
      login,
      account: { name, username, email: `${email[0]}•••@${email.split("@")[1]}` },
    });
  }
  if (!(await spendSignup(tx, pending)) || !(await attachGithub(tx, userId, subject)))
    return invalid();
  // Keep the original browser alive until issue() retires it. Under the same
  // account/policy locks, only our own version increment may change the snapshot.
  await retireIdentity(tx, app.settings.secret, userId, previous ?? undefined);
  await enqueue(tx, app.settings.secret, { kind: "factor-changed", to: actor.member.email });
  const updated = await lockMember(tx, userId);
  if (!updated || updated.p.securityVersion !== version + 1) throw denied();
  const next = bound ? await loginVersion(tx, userId, bound.clientId) : undefined;
  return issue(
    tx,
    app,
    updated,
    req,
    { id, userId, version: updated.p.securityVersion, previous, flow, policy: next, method },
    verified,
  );
}

export async function signupRequest(app: Identity, req: Request, action: string, raw: unknown) {
  if (!["github/pending", "github/cancel", "github/signup", "github/associate"].includes(action))
    return rejected(404);
  const parsed = (action === "github/signup" ? signupFields : ticketFields).safeParse(raw);
  if (!parsed.success) return rejected();
  const { ticket, username: handle }: { ticket: string; username?: string } = parsed.data;
  if (!(await allowAttempts(app, req, "github-signup", ticket, 20))) return limited();
  try {
    return await app.db.transaction(async (tx) => {
      const pending = await pendingSignup(tx, app, req.headers, ticket);
      if (!pending) return invalid();
      const result = await resolve(tx, app, req, action, pending, handle);
      // A failed flow claim or a concurrent link must also roll back account
      // creation, session revocation, notification, and the success audit.
      if (!result.ok) throw result;
      if (action !== "github/pending") result.headers.append("set-cookie", clearSignup(ticket));
      return result;
    });
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
}
