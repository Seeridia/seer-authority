import { z } from "zod";
import { loginVersion, readyFactor, type Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { flowId } from "../provider/browser-step";
import { githubBound } from "./address";
import {
  allowAttempts,
  denied,
  type Identity,
  limited,
  lockMember,
  rejected,
  reply,
  username,
} from "./common";
import {
  attachGithub,
  beginSignup,
  clearSignup,
  pendingSignup,
  spendSignup,
} from "./github-pending";
import { afterFirstFactor, issue, loginStep } from "./login";
import { enqueue } from "./outbox";
import { registerVerified } from "./registration";

const ticketFields = z.strictObject({ ticket: flowId });
const signupFields = ticketFields.extend({ username });
const invalid = () => rejected(400, "invalid_link");
type Pending = NonNullable<Awaited<ReturnType<typeof pendingSignup>>>;

async function create(tx: Tx, app: Identity, req: Request, pending: Pending, handle: string) {
  const { subject } = pending.data;
  if (pending.data.account) return invalid();
  if (!(await spendSignup(tx, pending))) return invalid();
  const id = await registerVerified(tx, handle);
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
  if (action === "github/back") {
    if (!account || !(await spendSignup(tx, pending))) return invalid();
    return beginSignup(
      tx,
      app,
      {
        login,
        subject,
        previous,
        flow,
        previousVersion: pending.data.previousVersion,
      },
      pending.expiresAt,
    );
  }
  if (handle) return create(tx, app, req, pending, handle);
  if (!account)
    return action === "github/pending"
      ? reply(200, { login, account: null, appName: bound?.client.name })
      : invalid();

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
  if (
    ![
      "github/pending",
      "github/cancel",
      "github/back",
      "github/signup",
      "github/associate",
    ].includes(action)
  )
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
