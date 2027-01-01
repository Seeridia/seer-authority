import { randomBytes, randomInt, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { emailCodeLifetimeSeconds } from "@/lib/email-code";
import type { Tx } from "../access/eligibility";
import { user, verification } from "../db/auth-schema";
import { principal } from "../db/schema";
import { flowId } from "../provider/browser-step";
import { digest } from "../provider/request";
import {
  allowAttempts,
  consumeProof,
  cookieValue,
  currentMember,
  denied,
  domainEmail,
  findIdentity,
  type Identity,
  inspectProof,
  invalidLogin,
  keyed,
  limited,
  lockMember,
  proofCookie,
  putProof,
  rejected,
  reply,
  secretToken,
  unavailable,
  username,
} from "./common";
import { loginContext, pendingLink, sameBrowser } from "./link-proof";
import { afterFirstFactor, loginStep } from "./login";
import { enqueue } from "./outbox";
import { registerVerified } from "./registration";

const start = z.strictObject({
  email: domainEmail,
  flow: flowId.optional(),
  linkTicket: flowId.optional(),
  loginOnly: z.literal(true).optional(),
});
const ticket = z.strictObject({ ticket: flowId });
const verify = ticket.extend({ code: z.string().regex(/^\d{6}$/) });
const create = ticket.extend({ username });
const context = loginContext.extend({ id: flowId, email: domainEmail });
const challenge = context.extend({
  tag: secretToken,
  failures: z.int().min(0).max(4),
  owner: z
    .strictObject({ id: z.string(), version: z.int().nullable(), verified: z.boolean() })
    .nullable(),
  linkTicket: flowId.optional(),
  loginOnly: z.boolean().optional(),
});
const proof = z.union([challenge, context]);
const kind = "email-login";
const cookie = (id: string) => `__Host-seer.email.${id}`;
const invalid = () => rejected(400, "expired_code");
const expired = () => rejected(403, "expired_flow");
const codeTag = (secret: string, id: string, code: string) =>
  keyed(secret, JSON.stringify([kind, id, code]));

async function begin(app: Identity, req: Request, input: z.infer<typeof start>) {
  const { email, flow, linkTicket, loginOnly } = input;
  if (flow && linkTicket) return rejected();
  if (flow && !(await loginStep(app.db, app, req.headers, flow))) return expired();
  if (!(await allowAttempts(app, req, "mail", email, 4))) return limited();
  const signed = await app.auth.api.getSession({ headers: req.headers });
  return app.db.transaction(async (tx) => {
    const prior = signed && (await currentMember(tx, app, req.headers));
    if (signed && prior?.device.id !== signed.session.id) return denied();
    if (linkTicket) {
      const pending = await pendingLink(tx, app, req.headers, linkTicket);
      if (!pending || pending.data.account) return rejected(400, "invalid_link");
    }
    // Capture ownership at send time. Always enqueue the same message and
    // return the same envelope, including for disabled or unknown accounts.
    const [owner] = await tx
      .select({
        id: user.id,
        verified: user.emailVerified,
        version: principal.securityVersion,
      })
      .from(user)
      .leftJoin(principal, eq(principal.userId, user.id))
      .where(eq(user.email, email));
    const id = randomBytes(18).toString("base64url");
    const code = randomInt(1_000_000).toString().padStart(6, "0");
    const data: z.infer<typeof challenge> = {
      id,
      email,
      flow,
      linkTicket,
      loginOnly,
      owner: owner ?? null,
      previous: prior?.device.id ?? null,
      previousVersion: prior?.p.securityVersion ?? null,
      tag: codeTag(app.settings.secret, id, code),
      failures: 0,
    };
    const saved = await putProof(
      tx,
      app.settings.secret,
      kind,
      email,
      data,
      emailCodeLifetimeSeconds * 1000,
    );
    await enqueue(tx, app.settings.secret, { to: email, kind: "verify", code }, saved);
    return reply(
      202,
      { ticket: id },
      new Headers({ "set-cookie": proofCookie(cookie(id), saved.token, emailCodeLifetimeSeconds) }),
    );
  });
}

async function checkCode(tx: Tx, app: Identity, req: Request, token: string, code: string) {
  // Serialize guesses on the original challenge, including concurrent tabs.
  const match = eq(verification.identifier, `seer.${kind}.${digest(token)}`);
  await tx.select({ id: verification.id }).from(verification).where(match).for("update");
  const current = await inspectProof(tx, kind, token, challenge);
  if (!current) return invalid();
  const data = current.data;
  const { id, email, owner, previous, previousVersion, flow, linkTicket } = data;
  const expected = codeTag(app.settings.secret, id, code);
  if (!timingSafeEqual(Buffer.from(data.tag), Buffer.from(expected))) {
    if (++data.failures >= 5) {
      await tx.delete(verification).where(match);
      return invalid();
    }
    await tx
      .update(verification)
      .set({ value: JSON.stringify(data) })
      .where(match);
    return rejected(400, "invalid_code");
  }
  if (!(await consumeProof(tx, kind, token, challenge))) return invalid();
  if (!(await sameBrowser(tx, app, req.headers, data))) return invalid();
  if (flow && !(await loginStep(tx, app, req.headers, flow))) return expired();
  const intent = { flow, previous, previousVersion };
  if (owner) {
    const actor = await lockMember(tx, owner.id);
    if (
      !actor ||
      !owner.verified ||
      !actor.member.emailVerified ||
      actor.member.email !== email ||
      actor.p.securityVersion !== owner.version ||
      (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date())
    )
      return invalidLogin();
    return afterFirstFactor(tx, app, actor, req, "email", { ...intent, linkTicket });
  }
  if (linkTicket || data.loginOnly || (await findIdentity(tx, email))) return invalidLogin();
  // A fresh, browser-only proof can now create one account, never sign in to
  // an address claimed by another registration in the meantime.
  const saved = await putProof(
    tx,
    app.settings.secret,
    kind,
    email,
    { id, email, ...intent },
    emailCodeLifetimeSeconds * 1000,
  );
  return reply(
    200,
    { signup: true },
    new Headers({ "set-cookie": proofCookie(cookie(id), saved.token, emailCodeLifetimeSeconds) }),
  );
}

async function complete(tx: Tx, app: Identity, req: Request, token: string, handle: string) {
  const verified = await consumeProof(tx, kind, token, context);
  if (!verified || !(await sameBrowser(tx, app, req.headers, verified.data))) return invalid();
  const { email, flow } = verified.data;
  if (flow && !(await loginStep(tx, app, req.headers, flow))) return expired();
  if (await findIdentity(tx, email)) return invalid();
  const id = await registerVerified(tx, handle, email);
  const actor = await lockMember(tx, id);
  if (!actor) throw denied();
  const result = await afterFirstFactor(tx, app, actor, req, "email", verified.data);
  if (!result.ok) throw result;
  return result;
}

export async function emailLogin(app: Identity, req: Request, action: string, raw: unknown) {
  if (!app.settings.mailer) return unavailable();
  if (action === "email/start") {
    const parsed = start.safeParse(raw);
    return parsed.success ? begin(app, req, parsed.data) : rejected();
  }
  if (!["email/verify", "email/create", "email/cancel"].includes(action)) return rejected(404);
  const schema = action === "email/create" ? create : action === "email/verify" ? verify : ticket;
  const parsed = schema.safeParse(raw);
  if (!parsed.success) return rejected();
  const input = parsed.data;
  const name = cookie(input.ticket);
  const token = cookieValue(req.headers, name);
  if (!token || !secretToken.safeParse(token).success) return invalid();
  const preview = await inspectProof(app.db, kind, token, proof);
  if (!preview || preview.data.id !== input.ticket) return invalid();
  const needsCode = "tag" in preview.data;
  if (action === "email/verify" && !needsCode) return invalid();
  if (action === "email/create" && needsCode) return invalid();
  if (
    action !== "email/cancel" &&
    !(await allowAttempts(app, req, "email-login", preview.data.email, 12))
  )
    return limited();
  try {
    const result = await app.db.transaction(async (tx) => {
      if ("code" in input && typeof input.code === "string")
        return checkCode(tx, app, req, token, input.code);
      if ("username" in input && typeof input.username === "string")
        return complete(tx, app, req, token, input.username);
      await consumeProof(tx, kind, token, proof);
      return reply(200);
    });
    if (result.ok && !result.headers.getSetCookie().some((line) => line.startsWith(`${name}=`)))
      result.headers.append("set-cookie", proofCookie(name, ""));
    return result;
  } catch (error) {
    if (error instanceof Response) return error;
    throw error;
  }
}
