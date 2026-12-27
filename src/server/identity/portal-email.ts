import { randomInt, timingSafeEqual } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { retireIdentity } from "../access/revocation";
import { record } from "../admin/audit";
import { readJson } from "../body";
import { user, verification } from "../db/auth-schema";
import {
  allowAttempts,
  currentMember,
  denied,
  domainEmail,
  findIdentity,
  type Identity,
  keyed,
  limited,
  putProof,
  random,
  rejected,
  reply,
  secretToken,
  unavailable,
} from "./common";
import { enqueue } from "./outbox";
import { portalContext } from "./portal-context";
import { eventDevice } from "./portal-events";
import { proofId } from "./proof-state";
import { reauthenticateSetup, setupFields } from "./security";

const kind = "portal-email";
const input = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("bind-email"), email: domainEmail, ...setupFields }),
  z.strictObject({ action: z.literal("resend"), email: domainEmail, ticket: secretToken }),
  z.strictObject({
    action: z.literal("confirm-email"),
    ticket: secretToken,
    code: z.string().regex(/^\d{6}$/),
  }),
]);
const challenge = z.strictObject({
  device: z.string(),
  version: z.int(),
  email: domainEmail,
  ticket: secretToken,
  tag: secretToken,
  failures: z.int().min(0).max(4),
});
const expired = () => rejected(400, "expired_code");

// Initial binding only. Replacing a verified address still goes through
// the existing security hold, cancellation and old-address notification.
export async function bindEmail(app: Identity, req: Request) {
  if (!app.settings.mailer) return unavailable();
  const raw = await readJson(req, 16384);
  const parsed = input.safeParse(raw);
  if (!parsed.success) return rejected();
  const data = parsed.data;
  const signed = await app.auth.api.getSession({ headers: req.headers });
  if (!signed) return denied();
  const { secret } = app.settings;
  const id = signed.user.id;
  if (!(await allowAttempts(app, req, "security", id, 8))) return limited();
  if (data.action !== "confirm-email" && !(await allowAttempts(app, req, "mail", data.email, 4)))
    return limited();
  const tag = (ticket: string, code: string) => keyed(secret, JSON.stringify([kind, ticket, code]));
  return app.db.transaction(async (tx) => {
    const actor = await currentMember(tx, app, req.headers);
    if (
      !actor ||
      actor.device.id !== signed.session.id ||
      actor.member.emailVerified ||
      (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date())
    )
      return denied();
    if (req.headers.get("if-match") !== `"${portalContext(secret, actor)}"`)
      return rejected(412, "version_conflict");
    const owner = eq(verification.id, proofId(secret, kind, id));
    const audit = async (action: string) =>
      record(
        tx,
        { actor: id, target: id, action, decision: "allowed", reason: "applied" },
        await eventDevice(tx, id, actor.device.userAgent),
      );
    async function send(email: string, device: string, version: number, deadline?: Date) {
      const ticket = random(),
        code = randomInt(1_000_000).toString().padStart(6, "0");
      const proof = await putProof(
        tx,
        secret,
        kind,
        id,
        { email, device, version, ticket, tag: tag(ticket, code), failures: 0 },
        deadline ?? 300_000,
      );
      if (!(await findIdentity(tx, email)))
        await enqueue(tx, secret, { to: email, kind: "verify", code }, proof);
      await audit("email.request");
      return reply(202, { ticket, expiresAt: proof.expiresAt });
    }
    if (data.action === "bind-email") {
      if (!(await reauthenticateSetup(tx, app, actor, req, raw, data))) return denied();
      return send(data.email, actor.device.id, actor.p.securityVersion);
    }
    const [row] = await tx
      .select()
      .from(verification)
      .where(and(owner, gt(verification.expiresAt, new Date())))
      .for("update");
    if (!row) return expired();
    const proof = challenge.parse(JSON.parse(row.value));
    if (
      proof.ticket !== data.ticket ||
      proof.version !== actor.p.securityVersion ||
      proof.device !== actor.device.id
    )
      return expired();
    if (data.action === "resend") {
      // Do not extend the identity proof by requesting additional codes.
      if (data.email !== proof.email) return expired();
      return send(proof.email, proof.device, proof.version, row.expiresAt);
    }
    if (!timingSafeEqual(Buffer.from(proof.tag), Buffer.from(tag(data.ticket, data.code)))) {
      if (++proof.failures >= 5) {
        await tx.delete(verification).where(owner);
        return expired();
      }
      await tx
        .update(verification)
        .set({ value: JSON.stringify(proof) })
        .where(owner);
      return rejected(400, "invalid_code");
    }
    await tx.delete(verification).where(owner);
    if (await findIdentity(tx, proof.email)) return expired();
    try {
      await tx.transaction(async (edit) => {
        await edit
          .update(user)
          .set({ email: proof.email, emailVerified: true })
          .where(eq(user.id, id));
      });
    } catch (error) {
      if (error instanceof Error && (error.cause as { code?: string })?.code === "23505")
        return expired();
      throw error;
    }
    await retireIdentity(tx, secret, id, actor.device.id);
    await audit("email.confirm");
    return reply(200);
  });
}
