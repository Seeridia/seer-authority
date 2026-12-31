import { randomBytes } from "node:crypto";
import { z } from "zod";
import { loginVersion, readyFactor, type Tx } from "../access/eligibility";
import { record } from "../admin/audit";
import { isPrivate } from "../admin/ingress";
import { authorization, loginBinding } from "../provider/authorization";
import { flowId, forgetPreviousSteps, readStep } from "../provider/browser-step";
import { navigate } from "../provider/flow";
import { signedFields, validateRequest } from "../provider/request";
import { confirmed } from "./center";
import {
  allowAttempts,
  consumeProof,
  cookieValue,
  findIdentity,
  type Identity,
  inspectProof,
  invalidLogin,
  limited,
  lockMember,
  loginIdentifier,
  type Member,
  matchesPassword,
  proofCookie,
  putProof,
  rejected,
  reply,
  secretToken,
} from "./common";
import { recordLoginSource } from "./connection-policy";
import { logout } from "./devices";
import { rememberEmail } from "./email-proof";
import {
  beginLink,
  canVerify,
  clearLink,
  externalSource,
  pendingLink,
  sameBrowser,
  spendLink,
  validSource,
} from "./link-proof";
import { eventDevice, portalLogin } from "./portal-events";
import { rememberExternal } from "./security";
import { factorFields, oneFactor, verifyFactor } from "./verification";

const ticketSchema = z.strictObject({
  id: flowId,
  userId: z.string(),
  previous: z.string().nullable(),
  previousVersion: z.int().nullable().optional(),
  version: z.number().int(),
  method: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  source: externalSource.optional(),
  flow: flowId.optional(),
  policy: z.string().optional(),
  linkTicket: flowId.optional(),
});
type Ticket = z.infer<typeof ticketSchema>;
const cookieName = (id: string) => `__Host-seer.factor.${id}`;
const login = z.strictObject({
  identifier: loginIdentifier,
  linkTicket: flowId.optional(),
  password: z.string().min(1).max(128),
});

export async function signIn(app: Identity, req: Request, raw: unknown) {
  const input = login.safeParse(raw);
  if (!input.success) return rejected();
  const { identifier, password } = input.data;
  const found = await findIdentity(app.db, identifier);
  if (!(await allowAttempts(app, req, "login", found?.id ?? identifier, 8))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = found && (await lockMember(tx, found.id));
    if (
      !(await matchesPassword(tx, app.auth, actor?.member.id, password)) ||
      !actor ||
      actor.member.email !== found?.email
    ) {
      await record(
        tx,
        {
          action: "login",
          target: found?.id,
          decision: "denied",
          reason: "invalid_credentials",
          resource: "password",
        },
        found ? await eventDevice(tx, found.id, req.headers.get("user-agent")) : undefined,
      );
      return invalidLogin();
    }
    return afterFirstFactor(tx, app, actor, req, "password", {
      linkTicket: input.data.linkTicket,
    });
  });
}

export async function loginStep(
  db: Identity["db"],
  app: Pick<Identity, "settings">,
  headers: Headers,
  id: string,
) {
  const step = await readStep(db, app.settings.secret, headers, id);
  if (step?.flow.stage !== "login") return;
  const fields = signedFields(new URLSearchParams(step.flow.query));
  const params = new URLSearchParams(fields);
  const client = await validateRequest(
    db,
    params,
    isPrivate(app.settings, headers),
    app.settings.catalog,
  );
  if (!client || fields.prompt === "none") return;
  // Only a prompt satisfied by this fresh login is removable.
  if (fields.prompt === "login") params.delete("prompt");
  return { step, client, params, clientId: fields.client_id };
}

export async function afterFirstFactor(
  tx: Tx,
  app: Identity,
  actor: Member,
  req: Request,
  method: Ticket["method"],
  intent: Partial<
    Pick<Ticket, "flow" | "previous" | "previousVersion" | "linkTicket" | "source">
  > = {},
) {
  const { linkTicket, previousVersion } = intent;
  let { flow, previous } = intent;
  const userId = actor.member.id;
  if (actor.member.twoFactorEnabled && !(await readyFactor(tx, userId))) return invalidLogin();
  if (linkTicket) {
    const pending = await pendingLink(tx, app, req.headers, linkTicket);
    if (
      !pending ||
      pending.data.account ||
      !(await canVerify(tx, app, req.headers, pending.data, actor, method)) ||
      flow ||
      (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date())
    )
      return rejected(400, "invalid_link");
    flow = pending.data.flow;
    previous = pending.data.previous;
  }
  const bound = flow && (await loginStep(tx, app, req.headers, flow));
  const policy = bound ? await loginVersion(tx, userId, bound.clientId) : undefined;
  if (flow && !policy) return rejected(403, "expired_flow");
  const existing = await app.scoped(tx).api.getSession({ headers: req.headers });
  if (previous !== undefined && (existing?.session.id ?? null) !== previous) return invalidLogin();
  const ticket: Ticket = {
    id: randomBytes(18).toString("base64url"),
    userId,
    previous: existing?.session.id ?? null,
    previousVersion,
    method,
    source: intent.source,
    linkTicket,
    version: actor.p.securityVersion,
    flow,
    policy,
  };
  if (!actor.member.twoFactorEnabled) return issue(tx, app, actor, req, ticket, false);
  const proof = await putProof(tx, app.settings.secret, "factor-login", ticket.id, ticket, 180_000);
  const headers = new Headers({ "set-cookie": proofCookie(cookieName(ticket.id), proof.token) });
  return reply(
    202,
    { challenge: "totp", location: `/sign-in/factor?ticket=${ticket.id}` },
    headers,
  );
}

export async function pendingFactor(
  app: Pick<Identity, "db" | "settings">,
  headers: Headers,
  id: string,
) {
  if (!flowId.safeParse(id).success) return;
  const token = cookieValue(headers, cookieName(id));
  if (!token || !secretToken.safeParse(token).success) return;
  const proof = await inspectProof(app.db, "factor-login", token, ticketSchema);
  if (!proof || proof.data.id !== id) return;
  return { token, ...proof };
}

export async function completeLogin(app: Identity, req: Request, raw: unknown) {
  const input = z
    .strictObject({ ticket: flowId, ...factorFields })
    .refine(oneFactor)
    .safeParse(raw);
  if (!input.success) return rejected();
  const { ticket } = input.data;
  const pending = await pendingFactor(app, req.headers, ticket);
  if (!pending) return invalidLogin();
  if (!(await allowAttempts(app, req, "security", pending.data.userId, 8))) return limited();
  const result = await app.db.transaction(async (tx) => {
    const actor = await lockMember(tx, pending.data.userId);
    const proof = await consumeProof(tx, "factor-login", pending.token, ticketSchema);
    if (
      !actor?.member.twoFactorEnabled ||
      !proof ||
      proof.data.id !== ticket ||
      actor.member.id !== proof.data.userId ||
      actor.p.securityVersion !== proof.data.version
    )
      return invalidLogin();
    const decision = await verifyFactor(tx, app.settings, actor.member.id, input.data, [
      "personal-login",
      ticket,
    ]);
    if (decision !== "accepted") {
      await record(
        tx,
        {
          action: "login",
          target: actor.member.id,
          decision: "denied",
          reason: "invalid_factor",
          resource: proof.data.method,
        },
        await eventDevice(tx, actor.member.id, req.headers.get("user-agent")),
      );
      return decision === "limited" ? limited() : invalidLogin();
    }
    if (proof.expiresAt <= new Date()) return invalidLogin();
    return issue(tx, app, actor, req, proof.data, true);
  });
  result.headers.append("set-cookie", proofCookie(cookieName(ticket), ""));
  return result;
}

// Only this transaction can turn a primary proof into a session. Recheck the
// original signed request, its browser, and the account/policy versions first.
export async function issue(
  tx: Tx,
  app: Identity,
  actor: Member,
  req: Request,
  ticket: Ticket,
  verified: boolean,
) {
  const { flow, userId, policy } = ticket;
  const auth = app.scoped(tx);
  const prior = await auth.api.getSession({ headers: req.headers });
  if (
    userId !== actor.member.id ||
    ticket.version !== actor.p.securityVersion ||
    (prior?.session.id ?? null) !== ticket.previous ||
    (ticket.previousVersion != null &&
      !(await sameBrowser(tx, app, req.headers, {
        previous: ticket.previous,
        previousVersion: ticket.previousVersion,
      }))) ||
    !!actor.member.twoFactorEnabled !== verified
  )
    return invalidLogin();
  const bound = flow ? await loginStep(tx, app, req.headers, flow) : undefined;
  if (flow && (!bound || !policy || policy !== (await loginVersion(tx, userId, bound.clientId))))
    return rejected(403, "expired_flow");
  if (ticket.source && !(await validSource(tx, app, ticket.source, userId, bound?.clientId)))
    return invalidLogin();
  // Authentication for linking stops at a separate confirmation. It grants
  // neither a session nor an authorization until the user explicitly accepts.
  if (ticket.linkTicket) {
    const pending = await pendingLink(tx, app, req.headers, ticket.linkTicket);
    if (
      !pending ||
      pending.data.account ||
      pending.data.flow !== flow ||
      !(await canVerify(tx, app, req.headers, pending.data, actor, ticket.method)) ||
      !(await spendLink(tx, pending))
    )
      return rejected(400, "invalid_link");
    const result = await beginLink(
      tx,
      app,
      {
        ...pending.data,
        account: {
          userId,
          version: actor.p.securityVersion,
          method: ticket.method,
          source: ticket.source,
          verified,
          policy,
        },
      },
      pending.expiresAt,
    );
    result.headers.append("set-cookie", clearLink(ticket.linkTicket));
    return result;
  }
  if (bound && !(await bound.step.claim())) return rejected(403, "expired_flow");
  const binding = flow ? await loginBinding(tx, flow, prior?.session.id) : undefined;
  if (flow && !binding) return rejected(403, "expired_flow");
  // Deleting the source session revokes both the reservation and unrelated grants.
  if (!binding?.switchFrom) {
    if (prior) await logout(tx, auth, req.headers, prior.session);
    await forgetPreviousSteps(tx, req.headers, flow);
  }
  const session = await confirmed.run({ id: userId, tx }, () =>
    auth.api.issueVerifiedSession({ returnHeaders: true, headers: req.headers }),
  );
  if (!session.response.sessionId || !session.headers.has("set-cookie"))
    throw new Error("Session unavailable");
  await recordLoginSource(tx, session.response.sessionId, ticket.method, ticket.source);
  if (ticket.source) {
    const fresh = await rememberExternal(
      tx,
      app.settings.secret,
      actor,
      session.response.sessionId,
      ticket.source,
      bound?.clientId,
    );
    if (fresh) session.headers.append("set-cookie", fresh);
  }
  if (ticket.method === "email") {
    const fresh = await rememberEmail(tx, app.settings.secret, actor, session.response.sessionId);
    if (fresh) session.headers.append("set-cookie", fresh);
  }
  await record(
    tx,
    {
      action: "login",
      actor: userId,
      target: userId,
      decision: "allowed",
      reason: verified ? "factor_verified" : "signed_in",
      resource: ticket.method,
    },
    await portalLogin(tx, app, actor, req.headers, session.headers, ticket.method),
  );
  if (!bound || !flow || !policy)
    return reply(
      200,
      { location: `/account/${app.settings.portal ?? "overview"}` },
      session.headers,
    );
  const cookies = session.headers.getSetCookie();
  const cookie = cookies.map((line) => line.split(";")[0]).join("; ");
  const { params } = bound;
  // Continue in-process. Neither the signed request nor the raw session is
  // returned as JSON. Reuse the existing redirect, consent and delivery checks.
  const response = await authorization.run(
    {
      id: flow,
      params,
      switchFrom: binding?.switchFrom,
      snapshot: { userId, version: policy },
      authenticatedFactor: verified ? userId : undefined,
    },
    async () => {
      const endpoint = `${app.settings.origin}/api/auth/oauth2/authorize?${params}`;
      const result = await auth.handler(new Request(endpoint, { headers: { cookie } }));
      return navigate(tx, app.settings, result, true);
    },
  );
  if (!response.ok) throw new Error("Authorization continuation unavailable");
  await bound.step.finish();
  for (const line of cookies) response.headers.append("set-cookie", line);
  return response;
}
