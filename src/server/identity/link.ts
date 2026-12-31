import { eq, sql } from "drizzle-orm";
import { z } from "zod";
import { loginVersion, readyFactor, type Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { account, verification } from "../db/auth-schema";
import { flowId } from "../provider/browser-step";
import {
  allowAttempts,
  currentMember,
  denied,
  type Identity,
  limited,
  lockMember,
  rejected,
  reply,
} from "./common";
import { allowedConnections, connectionVersion } from "./connection-policy";
import { externalStart } from "./external";
import {
  attach,
  attachmentEvent,
  beginLink,
  binding,
  canVerify,
  clearLink,
  connectionId,
  lockSubject,
  type Pending,
  pendingLink,
  spendLink,
  validSource,
} from "./link-proof";
import { issue, loginStep } from "./login";
import { enqueue } from "./outbox";
import { type Connection, connections } from "./providers";

const input = z.union([
  z.strictObject({
    action: z.literal("begin"),
    target: connectionId,
    operation: z.enum(["link", "unlink"]),
    flow: flowId.optional(),
    portal: z.boolean(),
  }),
  z.strictObject({ action: z.enum(["inspect", "authorize", "confirm", "cancel"]), ticket: flowId }),
]);
const invalid = () => rejected(400, "invalid_link");
export const describeConnection = ({ id, label }: Connection) => ({ id, label });

async function confirm(tx: Tx, app: Identity, req: Request, pending: Pending, c: Connection) {
  const { data } = pending;
  const { flow, previous, previousVersion, account: proof, subject, operation } = data;
  if (!proof || (operation === "link" && !subject)) return invalid();
  const { userId, version, method, verified, policy, source } = proof;
  if (subject) await lockSubject(tx, c.providerId, subject);
  const actor = await lockMember(tx, userId);
  if (
    !actor ||
    actor.p.securityVersion !== version ||
    (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date()) ||
    !!actor.member.twoFactorEnabled !== verified ||
    (verified && !(await readyFactor(tx, userId))) ||
    !(await canVerify(tx, app, req.headers, data, actor, method)) ||
    (source && !(await validSource(tx, app, source, userId, data.clientId))) ||
    (flow &&
      (!data.clientId || !policy || policy !== (await loginVersion(tx, userId, data.clientId)))) ||
    !(await spendLink(tx, pending))
  )
    return invalid();
  if (operation === "link" && subject) {
    if (!(await attach(tx, c, userId, subject))) return rejected(409, "identity_taken");
  } else {
    // The completed proof is an independent sign-in method. Its version is
    // checked under the same user lock as the removal and session invalidation.
    const row = await binding(tx, c.providerId, userId);
    if (!row || !data.portal || method === c.id) return denied();
    await tx.delete(account).where(eq(account.id, row.id));
    await tx.delete(verification).where(sql`case when ${verification.identifier} like 'seer.link.%'
    then ${verification.value}::jsonb @> ${JSON.stringify({ target: c.id, subject: row.subject })}::jsonb end`);
    await attachmentEvent(tx, userId, c.id, "unlink");
  }
  await retireIdentity(tx, app.settings.secret, userId, previous ?? undefined);
  await enqueue(tx, app.settings.secret, { kind: "factor-changed", to: actor.member.email });
  const updated = await lockMember(tx, userId);
  if (!updated || updated.p.securityVersion !== version + 1) throw denied();
  if (data.portal && operation === "link")
    return reply(200, { location: "/account/security?linked=1" });
  const next = data.clientId ? await loginVersion(tx, userId, data.clientId) : undefined;
  const result = await issue(
    tx,
    app,
    updated,
    req,
    {
      id: data.id,
      userId,
      version: updated.p.securityVersion,
      previous,
      previousVersion:
        previousVersion === version &&
        previous &&
        (await app.scoped(tx).api.getSession({ headers: req.headers }))?.user.id === userId
          ? version + 1
          : previousVersion,
      flow,
      policy: next,
      method,
      source,
    },
    verified,
  );
  if (!result.ok) throw result;
  return data.portal
    ? reply(200, { location: "/account/security?unlinked=1" }, result.headers)
    : result;
}

export async function linkRequest(app: Identity, req: Request, raw: unknown) {
  const parsed = input.safeParse(raw);
  if (!parsed.success) return rejected();
  const fields = parsed.data;
  if (
    !(await allowAttempts(
      app,
      req,
      "link",
      fields.action === "begin" ? fields.target : fields.ticket,
      25,
    ))
  )
    return limited();
  try {
    const result = await app.db.transaction(async (tx) => {
      const list = connections(app.settings);
      if (fields.action === "begin") {
        const { target, operation, flow, portal } = fields;
        const c = list.find((c) => c.id === target && c.adapter !== "qq" && c.providerId);
        if (!c || (portal && flow) || (operation === "unlink" && !portal)) return invalid();
        const current = await currentMember(tx, app, req.headers);
        if (
          portal &&
          (!current ||
            !!(await binding(tx, c.providerId, current.member.id)) !== (operation === "unlink"))
        )
          return denied();
        const step = flow ? await loginStep(tx, app, req.headers, flow) : undefined;
        if (flow && !step) return invalid();
        const clientId = step?.clientId;
        const revision =
          operation === "link"
            ? await connectionVersion(tx, app.settings, target, clientId)
            : c.revision;
        if (!revision) return denied();
        return beginLink(tx, app, {
          target,
          operation,
          portal,
          flow,
          clientId,
          revision,
          previous: current?.device.id ?? null,
          previousVersion: current?.p.securityVersion ?? null,
        });
      }
      const { ticket, action } = fields;
      const pending = await pendingLink(tx, app, req.headers, ticket);
      if (!pending) return invalid();
      const { data } = pending;
      const { portal, flow, operation, account: proof, subject } = data;
      const c = list.find((c) => c.id === data.target);
      if (!c || (flow && (await loginStep(tx, app, req.headers, flow))?.clientId !== data.clientId))
        return invalid();
      if (action === "cancel") {
        if (!(await spendLink(tx, pending))) return invalid();
        return reply(200, {
          location: portal ? "/account/security" : flow ? `/sign-in?flow=${flow}` : "/sign-in",
        });
      }
      if (action === "confirm") return confirm(tx, app, req, pending, c);
      const actor = proof ? await lockMember(tx, proof.userId) : undefined;
      if (
        proof &&
        (!actor ||
          actor.p.securityVersion !== proof.version ||
          (proof.source &&
            !(await validSource(tx, app, proof.source, proof.userId, data.clientId))))
      )
        return invalid();
      if (action === "authorize") return { target: c.id, ticket };
      const available = await allowedConnections(tx, app.settings, data.clientId);
      const methods = available.filter((entry) => entry.providerId !== c.providerId);
      const user = portal ? await currentMember(tx, app, req.headers) : undefined;
      const eligible = user
        ? (
            await Promise.all(
              methods.map(async (m) =>
                (await binding(tx, m.providerId, user.member.id)) ? m : null,
              ),
            )
          ).filter((m): m is Connection => !!m)
        : methods;
      return reply(200, {
        stage: !proof ? "verify" : subject || operation === "unlink" ? "confirm" : "authorize",
        operation,
        portal,
        target: describeConnection(c),
        connections: eligible.map(describeConnection),
        mail: !!app.settings.mailer,
        login: data.login,
        account: actor ? { username: actor.member.username, name: actor.member.name } : undefined,
      });
    });
    if (!(result instanceof Response))
      return externalStart(app, req, result.target, { linkTicket: result.ticket }, true);
    if (result.ok && fields.action !== "begin" && fields.action !== "inspect")
      result.headers.append("set-cookie", clearLink(fields.ticket));
    return result;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
}
