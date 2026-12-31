import { randomBytes } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { session } from "../db/auth-schema";
import {
  allowAttempts,
  consumeProof,
  cookieValue,
  findIdentity,
  type Identity,
  inspectProof,
  lockMember,
  loginIdentifier,
  matchesPassword,
  proofCookie,
  putProof,
  random,
  secretToken,
} from "../identity/common";
import { recordLoginSource } from "../identity/connection-policy";
import { factorQuery, methodsFor, verifyFactor } from "../identity/verification";
import { fault, record, result } from "./audit";
import {
  adminFactorFields,
  adminRole,
  allowAdminVerification,
  deviceToken,
  openAdmin,
  sessionSeconds,
  validFactor,
} from "./session";

const password = z.strictObject({
  identifier: loginIdentifier,
  password: z.string().min(1).max(128),
});
const ticketId = z.string().regex(/^[\w-]{24}$/);
const verify = z.strictObject({ ticket: ticketId, ...adminFactorFields }).refine(validFactor);
const ticketData = z.strictObject({
  ticket: ticketId,
  userId: z.string(),
  securityVersion: z.number().int(),
  revision: z.string(),
});
const challengeCookie = "__Host-seer.admin-login";
const purpose = "admin-login";

export async function beginLogin(app: Identity, req: Request, body: unknown, requestId: string) {
  const input = password.safeParse(body);
  if (!input.success) return fault(400, "invalid_request", requestId);
  const { identifier, password: credential } = input.data;
  const found = await findIdentity(app.db, identifier);
  // Share the password failure budget with the public login surface.
  if (!(await allowAttempts(app, req, "login", found?.id ?? identifier, 8)))
    return fault(429, "rate_limited", requestId);
  return app.db.transaction(async (tx) => {
    const actor = found && (await lockMember(tx, found.id));
    const matches = await matchesPassword(tx, app.auth, actor?.member.id, credential);
    const role = actor && matches && (await adminRole(tx, actor));
    if (!role || !actor || found?.email !== actor.member.email) {
      await record(
        tx,
        {
          action: "admin.session",
          resource: "console",
          target: found?.id,
          decision: "denied",
          reason: "invalid_credentials",
        },
        requestId,
      );
      return fault(401, "invalid_credentials", requestId);
    }
    const ticket = randomBytes(18).toString("base64url");
    const proof = await putProof(
      tx,
      app.settings.secret,
      purpose,
      actor.member.id,
      {
        ticket,
        userId: actor.member.id,
        securityVersion: actor.p.securityVersion,
        revision: role.revision,
      },
      180_000,
    );
    return result(
      202,
      { challenge: "totp", ticket, expiresAt: proof.expiresAt, ...(await methodsFor(tx, actor)) },
      new Headers({
        "set-cookie": proofCookie(challengeCookie, proof.token).replace(
          "SameSite=Lax",
          "SameSite=Strict",
        ),
      }),
    );
  });
}

export async function finishLogin(app: Identity, req: Request, body: unknown, requestId: string) {
  const input = verify.safeParse(body);
  if (!input.success) return fault(400, "invalid_request", requestId);
  const { ticket, action } = input.data;
  const token = cookieValue(req.headers, challengeCookie);
  if (!token || !secretToken.safeParse(token).success)
    return fault(403, "challenge_expired", requestId);
  const pending = await inspectProof(app.db, purpose, token, ticketData);
  if (!pending || pending.data.ticket !== ticket) return fault(403, "challenge_expired", requestId);
  const { userId } = pending.data;
  if (!(await allowAdminVerification(app, req, userId, action)))
    return fault(429, "rate_limited", requestId);
  const response = await app.db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(417740601)`);
    const actor = await lockMember(tx, userId);
    const proof = action
      ? await inspectProof(tx, purpose, token, ticketData)
      : await consumeProof(tx, purpose, token, ticketData);
    const role = actor && (await adminRole(tx, actor));
    const deny = async (status: number, reason: string) => {
      await record(
        tx,
        {
          action: "admin.session",
          resource: "console",
          target: userId,
          decision: "denied",
          reason,
        },
        requestId,
      );
      return fault(status, reason, requestId);
    };
    if (
      !proof ||
      !actor ||
      !role ||
      proof.data.ticket !== ticket ||
      proof.data.userId !== userId ||
      proof.data.revision !== role.revision ||
      proof.data.securityVersion !== actor.p.securityVersion
    )
      return deny(403, "challenge_expired");
    const scope = ["admin-login", ticket, role.revision];
    if (action) return factorQuery(tx, app.settings, actor, action, scope);
    const decision = await verifyFactor(tx, app.settings, userId, input.data, scope);
    if (decision === "limited") return deny(429, "rate_limited");
    if (decision !== "accepted") return deny(403, "invalid_code");
    if (proof.expiresAt <= new Date()) return deny(403, "challenge_expired");

    // This device participates in normal revocation and expiry. No signed
    // Better Auth cookie or raw session token ever leaves the transaction.
    const raw = random();
    const key = deviceToken(app, raw);
    const auth = await app.scoped(tx).$context;
    const created = await auth.internalAdapter.createSession(
      userId,
      false,
      {
        token: key,
        userAgent: req.headers.get("user-agent")?.slice(0, 512) ?? "",
        expiresAt: new Date(Date.now() + sessionSeconds * 1000),
      },
      true,
    );
    const [device] = await tx
      .select()
      .from(session)
      .where(and(eq(session.id, created.id), eq(session.userId, userId), eq(session.token, key)))
      .for("update");
    if (!device || device.expiresAt <= new Date())
      throw new Error("Unconfirmed administrator device");
    await recordLoginSource(tx, device.id, "password");
    return openAdmin(tx, app, requestId, { ...actor, device }, role.revision, raw);
  });
  if (!action) response.headers.append("set-cookie", proofCookie(challengeCookie, "", 0));
  return response;
}
