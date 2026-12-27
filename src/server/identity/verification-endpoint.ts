import { z } from "zod";
import { loginVersion, type Tx } from "../access/eligibility";
import { currentTransaction } from "../access/transaction";
import { isPrivate } from "../admin/ingress";
import { loginBinding } from "../provider/authorization";
import { flowId, readStep } from "../provider/browser-step";
import { signedFields, validateRequest } from "../provider/request";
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
import { loginStep, pendingFactor } from "./login";
import { changeScope } from "./security";
import { factorQuery, verificationStatus } from "./verification";

const empty = z.strictObject({});
const subject = z.union([z.strictObject({ ticket: flowId }), z.strictObject({ flow: flowId })]);
const change = z.strictObject({
  path: z
    .string()
    .regex(
      /^\/api\/v1\/(?:identity\/(?:change-password|change-email|github\/(?:start|unlink)|passkey\/(?:register-options|remove)|factor\/(?:start|codes|register-options|remove|preference))|me\/(?:profile|logout-all|logout-others|sessions\/dev_[\w-]{43}(?:\/apps\/[\w-]{1,128})?))$/,
    ),
  ifMatch: z.string().max(256).optional(),
  body: z.record(z.string(), z.union([z.string(), z.boolean()])),
});

async function flowSubject(tx: Tx, app: Identity, req: Request, id: string) {
  const step = await readStep(tx, app.settings.secret, req.headers, id);
  if (step?.flow.stage !== "totp") return;
  const { flow } = step;
  const query = signedFields(new URLSearchParams(flow.query));
  const client = await validateRequest(
    tx,
    new URLSearchParams(query),
    isPrivate(app.settings, req.headers),
    app.settings.catalog,
  );
  if (!client) return;
  const session = await app.scoped(tx).api.getSession({ headers: req.headers });
  if (flow.ticket) {
    const binding = await loginBinding(tx, flow.id, session?.session.id);
    if (!flow.snapshot || !binding || (session && !binding.switchFrom)) return;
    const { userId, version } = flow.snapshot;
    if ((await loginVersion(tx, userId, query.client_id)) !== version) return;
    return { userId, scope: ["native-login", id, version] };
  }
  if (!session) return;
  const userId = session.user.id;
  const sessionId = session.session.id;
  const current = await currentTransaction(
    tx,
    { clientId: query.client_id, userId, sessionId },
    { id, nonce: query.nonce, query },
    undefined,
    app.settings.catalog,
  );
  if (current?.flow.state !== "pending" || !current.access.proofRequired) return;
  return { userId, scope: ["oauth-step", id, sessionId] };
}

export async function verificationRequest(
  app: Identity,
  req: Request,
  action: string,
  raw: unknown,
) {
  const status = action === "factor/status";
  const query = action === "factor/options" ? "options" : "methods";
  const login = subject.safeParse(raw);
  const personal = change.safeParse(raw);
  const current = empty.safeParse(raw).success;
  if (status && !current) return rejected();
  if (query === "methods" && !current && !login.success) return rejected();
  if (query === "options" && !personal.success && !login.success) return rejected();
  return app.db.transaction(async (tx) => {
    const rate = async (userId: string) =>
      query === "methods" || allowAttempts({ ...app, db: tx }, req, "key-options", userId, 20);
    if (login.success) {
      if ("flow" in login.data) {
        const subject = await flowSubject(tx, app, req, login.data.flow);
        const actor = subject && (await lockMember(tx, subject.userId));
        if (!subject || !actor?.member.twoFactorEnabled) return denied();
        if (!(await rate(subject.userId))) return limited();
        return factorQuery(tx, app.settings, actor, query, subject.scope);
      }
      const ticket = login.data.ticket;
      const pending = await pendingFactor({ db: tx, settings: app.settings }, req.headers, ticket);
      if (!pending) return denied();
      const { userId, flow, version, policy, previous } = pending.data;
      const actor = await lockMember(tx, userId);
      const session = await app.scoped(tx).api.getSession({ headers: req.headers });
      if (
        !actor?.member.twoFactorEnabled ||
        actor.p.securityVersion !== version ||
        previous !== (session?.session.id ?? null) ||
        pending.expiresAt <= new Date()
      )
        return denied();
      if (flow) {
        const bound = await loginStep(tx, app, req.headers, flow);
        if (!bound || !policy || policy !== (await loginVersion(tx, userId, bound.clientId)))
          return denied();
      }
      if (!(await rate(userId))) return limited();
      return factorQuery(tx, app.settings, actor, query, ["personal-login", ticket]);
    }
    const actor = await currentMember(tx, app, req.headers);
    if (!actor) return denied();
    if (status) return reply(200, await verificationStatus(tx, actor));
    if (!personal.success) return factorQuery(tx, app.settings, actor, "methods", []);
    const { path, body, ifMatch } = personal.data;
    if (
      "securityKey" in body ||
      "code" in body ||
      (path === "/api/v1/me/profile" && body.action !== "bind-email") ||
      (path === "/api/v1/identity/github/start" && body.link !== true)
    )
      return rejected();
    if (!(await rate(actor.member.id))) return limited();
    return factorQuery(
      tx,
      app.settings,
      actor,
      "options",
      changeScope(actor.device.id, path, ifMatch ?? null, body),
    );
  });
}
