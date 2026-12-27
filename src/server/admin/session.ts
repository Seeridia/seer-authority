import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { readyFactor, type Tx } from "../access/eligibility";
import { session as devices } from "../db/auth-schema";
import { adminSession, authorityAdmin } from "../db/schema";
import { isPlaceholderEmail } from "../identity/address";
import {
  allowAttempts,
  cookieValue,
  currentMember,
  type Device,
  type Identity,
  keyed,
  lockMember,
  type Member,
  proofCookie,
  random,
  secretToken,
} from "../identity/common";
import {
  type FactorProof,
  factorFields,
  factorQuery,
  methodsFor,
  oneFactor,
  queryFactor,
  verifyFactor,
} from "../identity/verification";
import { fault, record, result } from "./audit";

const cookieName = "__Host-seer.admin";
const standaloneCookie = "__Host-seer.admin-device";
export const sessionSeconds = 4 * 3600;
export const deviceToken = (app: Identity, token: string) =>
  keyed(app.settings.secret, `admin-device.${token}`);
const idleMs = 30 * 60_000;
export const adminFactorFields = { ...factorFields, action: queryFactor.optional() };
export const validFactor = (v: FactorProof & { action?: string }) =>
  v.action ? !v.code && !v.securityKey : oneFactor(v);
export const sessionBody = z.strictObject(adminFactorFields).refine(validFactor);
export const stepBody = z
  .strictObject({
    challenge: z.string().regex(/^[\w-]{43}$/),
    ...adminFactorFields,
  })
  .refine(validFactor);
// Discovering methods and acquiring a WebAuthn challenge must not consume
// an authentication attempt. Only a strictly parsed, proof-free action gets
// this separate, bounded allowance (methods + options + one retry per proof).
export function allowAdminVerification(
  app: Identity,
  req: Request,
  userId: string,
  action: z.infer<typeof queryFactor> | undefined,
) {
  return action
    ? allowAttempts(app, req, "admin-prepare", userId, 36)
    : allowAttempts(app, req, "admin", userId, 12);
}

export type Acting = {
  tx: Tx;
  app: Identity;
  req: Request;
  requestId: string;
  device: Device;
  userId: string;
  role: string;
  session: typeof adminSession.$inferSelect;
  confirmed: boolean;
};
// An opaque form binding, independent of the cookie. A form from another
// tab must not commit after the browser switched to a new administrator.
const contextFor = (app: Identity, id: string) => keyed(app.settings.secret, `admin-form.${id}`);
export async function adminRole(tx: Tx, actor: Member) {
  const userId = actor.member.id;
  const [grant] = await tx
    .select()
    .from(authorityAdmin)
    .where(eq(authorityAdmin.userId, userId))
    .for("share");
  if (
    !grant ||
    !actor.member.emailVerified ||
    isPlaceholderEmail(actor.member.email) ||
    !actor.member.twoFactorEnabled ||
    (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date()) ||
    !(await readyFactor(tx, userId))
  )
    return;
  return grant;
}

async function consoleDevice(tx: Tx, app: Identity, headers: Headers) {
  const token = cookieValue(headers, standaloneCookie);
  if (!token || !secretToken.safeParse(token).success) return;
  const criteria = eq(devices.token, deviceToken(app, token));
  const [owner] = await tx.select({ id: devices.userId }).from(devices).where(criteria);
  if (!owner) return;
  const actor = await lockMember(tx, owner.id);
  if (!actor) return;
  const [device] = await tx
    .select()
    .from(devices)
    .where(and(criteria, eq(devices.userId, owner.id)))
    .for("update");
  if (!device || device.expiresAt <= new Date()) return;
  return { ...actor, device };
}

export async function openAdmin(
  tx: Tx,
  app: Identity,
  requestId: string,
  device: Device,
  role: string,
  standalone?: string,
) {
  const userId = device.member.id;
  const raw = standalone ? `console.${random()}` : random();
  const now = new Date();
  const expiresAt = new Date(
    Math.min(now.getTime() + sessionSeconds * 1000, device.device.expiresAt.getTime()),
  );
  if (expiresAt <= now) return fault(401, "login_required", requestId);
  const row = {
    id: keyed(app.settings.secret, `admin.${raw}`),
    userId,
    sessionId: device.device.id,
    roleRevision: role,
    securityVersion: device.p.securityVersion,
    verifiedAt: now,
    createdAt: now,
    lastActive: now,
    expiresAt,
  };
  await tx
    .insert(adminSession)
    .values(row)
    .onConflictDoUpdate({ target: adminSession.sessionId, set: row });
  await record(
    tx,
    {
      actor: userId,
      action: "admin.session",
      resource: standalone ? "console" : undefined,
      decision: "allowed",
      reason: "verified",
    },
    requestId,
  );
  const headers = new Headers();
  const set = (name: string, value: string) =>
    headers.append(
      "set-cookie",
      proofCookie(name, value, sessionSeconds).replace("SameSite=Lax", "SameSite=Strict"),
    );
  set(cookieName, raw);
  if (standalone) set(standaloneCookie, standalone);
  return result(
    200,
    {
      name: device.member.name,
      verification: await methodsFor(tx, device),
      userId,
      expiresAt,
      verifiedAt: now,
      formContext: contextFor(app, row.id),
    },
    headers,
  );
}

export async function withAdmin(
  tx: Tx,
  app: Identity,
  req: Request,
  requestId: string,
  body: unknown,
  run: (ctx: Acting) => Promise<Response>,
) {
  // A shared account-lock order prevents two administrators disabling one
  // another concurrently. Ordinary sessions and protocol requests do not use it.
  const readOnly =
    req.method === "GET" ||
    (req.method === "POST" &&
      ["/api/v1/admin/users/search", "/api/v1/admin/audit/search"].includes(
        new URL(req.url).pathname,
      ));
  if (!readOnly) await tx.execute(sql`select pg_advisory_xact_lock(417740601)`);
  const sessionPath = new URL(req.url).pathname === "/api/v1/admin/session";
  const raw = cookieValue(req.headers, cookieName);
  // Prefix is only a routing hint. Both the device and management proof must
  // match the same database record, with no fallback between login modes.
  const standalone = raw?.startsWith("console.") && !(sessionPath && req.method === "POST");
  const device = standalone
    ? await consoleDevice(tx, app, req.headers)
    : await currentMember(tx, app, req.headers);
  if (!device) return fault(401, "login_required", requestId);
  const userId = device.member.id;
  const grant = await adminRole(tx, device);
  const action = "admin.session";
  const deny = async (status: number, reason: string) => {
    await record(tx, { actor: userId, action, decision: "denied", reason }, requestId);
    return fault(status, reason, requestId);
  };
  if (!grant) return deny(403, "access_denied");
  const criteria = eq(adminSession.sessionId, device.device.id);
  if (sessionPath && req.method === "DELETE") {
    if (standalone) {
      const removed = await tx
        .delete(adminSession)
        .where(and(criteria, eq(adminSession.id, keyed(app.settings.secret, `admin.${raw}`))))
        .returning({ id: adminSession.id });
      if (!removed.length) return fault(403, "admin_session_required", requestId);
      await tx.delete(devices).where(eq(devices.id, device.device.id));
    } else await tx.delete(adminSession).where(criteria);
    await record(
      tx,
      { actor: userId, action: "admin.logout", decision: "allowed", reason: "closed" },
      requestId,
    );
    const headers = new Headers({ "set-cookie": proofCookie(cookieName, "", 0) });
    if (standalone) headers.append("set-cookie", proofCookie(standaloneCookie, "", 0));
    return result(204, {}, headers);
  }
  if (sessionPath && req.method === "POST") {
    const parsed = sessionBody.safeParse(body);
    if (!parsed.success) return fault(400, "invalid_request", requestId);
    const scope = ["admin-session", device.device.id, grant.revision];
    if (parsed.data.action) return factorQuery(tx, app.settings, device, parsed.data.action, scope);
    const proof = await verifyFactor(tx, app.settings, userId, parsed.data, scope);
    if (proof !== "accepted")
      return deny(
        proof === "limited" ? 429 : 403,
        proof === "limited" ? "rate_limited" : "invalid_code",
      );
    return openAdmin(tx, app, requestId, device, grant.revision);
  }
  if (!raw) return fault(403, "admin_session_required", requestId);
  const [session] = await tx
    .select()
    .from(adminSession)
    .where(
      and(
        criteria,
        eq(adminSession.id, keyed(app.settings.secret, `admin.${raw}`)),
        eq(adminSession.userId, userId),
      ),
    )
    .for("update");
  if (
    !session ||
    session.roleRevision !== grant.revision ||
    session.securityVersion !== device.p.securityVersion ||
    expired(session)
  ) {
    if (session) {
      await tx.delete(adminSession).where(criteria);
      if (standalone) await tx.delete(devices).where(eq(devices.id, device.device.id));
    }
    return standalone
      ? fault(401, "login_required", requestId)
      : fault(403, "admin_session_required", requestId);
  }
  const formContext = contextFor(app, session.id);
  if (sessionPath && req.method === "GET")
    return result(200, {
      name: device.member.name,
      verification: await methodsFor(tx, device),
      userId,
      expiresAt: session.expiresAt,
      verifiedAt: session.verifiedAt,
      formContext,
    });
  const confirmation = req.headers.get("x-seer-confirm");
  const confirmed = confirmation === `recent.${formContext}`;
  if (!confirmed && confirmation?.startsWith("recent."))
    return fault(403, "admin_session_changed", requestId);
  const response = await run({
    tx,
    app,
    req,
    requestId,
    device,
    userId,
    role: grant.revision,
    session,
    confirmed,
  });
  if (response.ok && !readOnly)
    await tx
      .update(adminSession)
      .set({ lastActive: new Date() })
      .where(eq(adminSession.id, session.id));
  return response;
}
export function expired(session: typeof adminSession.$inferSelect) {
  const now = Date.now();
  return session.expiresAt.getTime() <= now || session.lastActive.getTime() + idleMs <= now;
}
