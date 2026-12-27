import { and, eq, or, sql } from "drizzle-orm";
import { z } from "zod";
import { retireIdentity } from "../access/revocation";
import { selfEvent } from "../admin/audit";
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
  keyed,
  limited,
  lockMember,
  phrase,
  proofCookie,
  putProof,
  random,
  rejected,
  reply,
  secretToken,
  unavailable,
  username,
} from "./common";
import { loginStep } from "./login";
import { enqueue } from "./outbox";
import { hasCredential, reauthenticateSetup, setupFields } from "./security";

const mailRequest = z.strictObject({ email: domainEmail, flow: flowId.optional() });
const requestFields = mailRequest.extend({ username });
const owner = { userId: z.string(), version: z.int() };
const resetProof = mailRequest.extend(owner);
// The original address can be an internal placeholder. The new one cannot.
const changeProof = z.strictObject({ ...owner, email: z.email().max(254), next: domainEmail });
const verifyFields = z.strictObject({ token: secretToken, password: phrase });
const accepted = () => reply(202, { ok: true });
const linkError = () => rejected(400, "invalid_link");
const mailLife = 15 * 60_000;
const cancelCookie = "__Host-seer.change";
const cancelTag = (key: string, userId: string, device: string, version: number, until: Date) =>
  keyed(key, JSON.stringify(["cancel-change", userId, device, version, until.getTime()]));

export async function lifecycle(app: Identity, req: Request, action: string, raw: unknown) {
  const { db, settings } = app;
  if (action === "inspect-email") {
    const input = z.strictObject({ token: secretToken }).safeParse(raw);
    if (!input.success) return linkError();
    if (!(await allowAttempts(app, req, "inspection", input.data.token, 12))) return limited();
    const hash = digest(input.data.token);
    const [row] = await db
      .select({
        ref: verification.identifier,
        end: verification.expiresAt,
        contents: verification.value,
      })
      .from(verification)
      .where(
        or(
          eq(verification.identifier, `seer.verify.${hash}`),
          eq(verification.identifier, `seer.change.${hash}`),
          eq(verification.identifier, `seer.reset.${hash}`),
        ),
      );
    if (!row || row.end.getTime() <= Date.now()) return linkError();
    if (row.ref.startsWith("seer.change.")) return reply(200, { kind: "change" });
    const fields = row.ref.startsWith("seer.reset.") ? resetProof : requestFields;
    const parsed = fields.safeParse(JSON.parse(row.contents));
    if (!parsed.success) return linkError();
    // The mail link proves mailbox access only. A continuation is visible
    // exclusively to the browser that can still present the original login step.
    const { flow } = parsed.data;
    const step = flow && (await loginStep(db, app, req.headers, flow));
    const resume = step ? { flow, appName: step.client.name } : {};
    return reply(
      200,
      "username" in parsed.data
        ? { kind: "verify", username: parsed.data.username, ...resume }
        : { kind: "reset", ...resume },
    );
  }
  if (action === "change-email") {
    const input = z.strictObject({ email: domainEmail, ...setupFields }).safeParse(raw);
    if (!input.success) return rejected();
    if (!settings.mailer) return unavailable();
    const { email } = input.data;
    const signed = await app.auth.api.getSession({ headers: req.headers });
    if (!signed) return denied();
    if (
      !(await allowAttempts(app, req, "security", signed.user.id, 6)) ||
      !(await allowAttempts(app, req, "mail", email, 4))
    )
      return limited();
    return db.transaction(async (tx) => {
      const actor = await currentMember(tx, app, req.headers);
      if (
        !actor ||
        actor.device.id !== signed.session.id ||
        (actor.member.emailVerified && !input.data.password) ||
        !(await reauthenticateSetup(tx, app, actor, req, raw, input.data))
      )
        return denied();
      const { member, device, p } = actor;
      if (member.email === email) return rejected();
      const occupied = !!(await findIdentity(tx, email));
      const until = new Date(Date.now() + mailLife);
      await retireIdentity(tx, settings.secret, member.id, device.id, until);
      await selfEvent(tx, member.id, "email.request");
      // Give the initiating session the same cancellation option even when
      // the target is occupied. The cookie cannot verify or select an email.
      const response = accepted();
      const tag = cancelTag(settings.secret, member.id, device.id, p.securityVersion + 1, until);
      response.headers.append("set-cookie", proofCookie(cancelCookie, tag, mailLife / 1000));
      if (occupied) return response;
      const proof = await putProof(
        tx,
        settings.secret,
        "change",
        member.id,
        {
          userId: member.id,
          email: member.email,
          next: email,
          version: p.securityVersion + 1,
        },
        until,
      );
      await enqueue(
        tx,
        settings.secret,
        {
          kind: "change",
          to: email,
          url: `${settings.origin}/verify-email#token=${proof.token}`,
        },
        proof,
      );
      return response;
    });
  }
  if (action === "cancel-change") {
    if (!z.strictObject({}).safeParse(raw).success) return rejected();
    const tag = cookieValue(req.headers, cancelCookie);
    if (!tag || !secretToken.safeParse(tag).success) return denied();
    return db.transaction(async (tx) => {
      const actor = await currentMember(tx, app, req.headers);
      if (!actor) return denied();
      const { member, device, p } = actor;
      const until = p.emailChangeUntil;
      if (
        !until ||
        until <= new Date() ||
        tag !== cancelTag(settings.secret, member.id, device.id, p.securityVersion, until)
      )
        return denied();
      await retireIdentity(tx, settings.secret, member.id, device.id);
      await selfEvent(tx, member.id, "email.cancel");
      return reply(200, { ok: true }, new Headers({ "set-cookie": proofCookie(cancelCookie, "") }));
    });
  }
  if (action === "confirm-change") {
    const input = z.strictObject({ token: secretToken }).safeParse(raw);
    if (!input.success) return rejected();
    if (!(await allowAttempts(app, req, "redeem", input.data.token, 5))) return limited();
    return db.transaction(async (tx) => {
      const preview = await inspectProof(tx, "change", input.data.token, changeProof);
      if (!preview) return linkError();
      const actor = await lockMember(tx, preview.data.userId);
      const proof = await consumeProof(tx, "change", input.data.token, changeProof);
      if (!proof || preview.data.userId !== proof.data.userId) return linkError();
      const { userId, email, next, version } = proof.data;
      if (
        !actor ||
        actor.member.email !== email ||
        actor.p.securityVersion !== version ||
        actor.p.emailChangeUntil?.getTime() !== proof.expiresAt.getTime() ||
        proof.expiresAt.getTime() <= Date.now() ||
        (await findIdentity(tx, next))
      )
        return linkError();
      await tx.update(user).set({ email: next, emailVerified: true }).where(eq(user.id, userId));
      await retireIdentity(tx, settings.secret, userId);
      await enqueue(tx, settings.secret, { kind: "email-changed", to: email });
      await selfEvent(tx, userId, "email.confirm");
      return reply(200);
    });
  }
  if (action === "forgot-password") {
    const input = mailRequest.safeParse(raw);
    if (!input.success) return rejected();
    const { email, flow } = input.data;
    if (flow && !(await loginStep(db, app, req.headers, flow)))
      return rejected(403, "expired_flow");
    if (!settings.mailer) return unavailable();
    if (!(await allowAttempts(app, req, "mail", email, 4))) return limited();
    return db.transaction(async (tx) => {
      const target = await findIdentity(tx, email);
      const actor = target && (await lockMember(tx, target.id));
      if (
        actor?.member.emailVerified &&
        actor.member.email === email &&
        (await hasCredential(tx, actor.member.id))
      ) {
        const proof = await putProof(
          tx,
          settings.secret,
          "reset",
          actor.member.id,
          { userId: actor.member.id, email, flow, version: actor.p.securityVersion },
          mailLife,
        );
        await enqueue(
          tx,
          settings.secret,
          {
            kind: "reset",
            to: email,
            url: `${settings.origin}/reset-password#token=${proof.token}`,
          },
          proof,
        );
      }
      return accepted();
    });
  }
  if (action === "reset-password") {
    const input = verifyFields.safeParse(raw);
    if (!input.success) return rejected();
    if (!(await allowAttempts(app, req, "redeem", input.data.token, 5))) return limited();
    return db.transaction(async (tx) => {
      const preview = await inspectProof(tx, "reset", input.data.token, resetProof);
      if (!preview) return linkError();
      const actor = await lockMember(tx, preview.data.userId);
      const proof = await consumeProof(tx, "reset", input.data.token, resetProof);
      if (!proof || preview.data.userId !== proof.data.userId) return linkError();
      const { userId, email, version } = proof.data;
      if (
        !actor ||
        actor.member.email !== email ||
        actor.p.securityVersion !== version ||
        !(await hasCredential(tx, userId)) ||
        proof.expiresAt.getTime() <= Date.now()
      )
        return linkError();
      // Invoke Better Auth's reset operation inside the same transaction. Its
      // short-lived internal hand-off never leaves this process or commits.
      const auth = app.scoped(tx);
      const token = random();
      await (await auth.$context).internalAdapter.createVerificationValue({
        identifier: `reset-password:${token}`,
        value: userId,
        expiresAt: proof.expiresAt,
      });
      await auth.api.resetPassword({ body: { token, newPassword: input.data.password } });
      await retireIdentity(tx, settings.secret, userId);
      await enqueue(tx, settings.secret, { kind: "password-changed", to: email });
      await selfEvent(tx, userId, "password.reset");
      return reply(200);
    });
  }
  if (action === "sign-up") {
    const input = requestFields.safeParse(raw);
    if (!input.success) return rejected();
    const { email, flow } = input.data;
    if (flow && !(await loginStep(db, app, req.headers, flow)))
      return rejected(403, "expired_flow");
    if (!settings.mailer) return unavailable();
    if (!(await allowAttempts(app, req, "mail", email, 4))) return limited();
    return db.transaction(async (tx) => {
      if (!(await findIdentity(tx, email))) {
        const proof = await putProof(tx, settings.secret, "verify", email, input.data, mailLife);
        await enqueue(
          tx,
          settings.secret,
          {
            kind: "verify",
            to: email,
            url: `${settings.origin}/verify-email#token=${proof.token}`,
          },
          proof,
        );
      }
      return accepted();
    });
  }
  if (action === "verify-email") {
    const input = verifyFields.extend({ username: username.optional() }).safeParse(raw);
    if (!input.success) return rejected();
    if (!(await allowAttempts(app, req, "redeem", input.data.token, 5))) return limited();
    return db.transaction(async (tx) => {
      const preview = await inspectProof(tx, "verify", input.data.token, requestFields);
      if (!preview) return linkError();
      const handle = input.data.username ?? preview.data.username;
      // Check handle availability only after mailbox proof. Serialize two
      // different verified inboxes choosing the same handle concurrently.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtextextended(${handle}, 0))`);
      if (await findIdentity(tx, handle)) return rejected(409, "username_unavailable");
      const proof = await consumeProof(tx, "verify", input.data.token, requestFields);
      if (!proof || (await findIdentity(tx, proof.data.email))) return linkError();
      const auth = app.scoped(tx);
      const result = await auth.api.signUpEmail({
        body: {
          email: proof.data.email,
          username: handle,
          name: handle,
          password: input.data.password,
        },
      });
      if (result.token || !result.user?.id || result.user.email !== proof.data.email)
        throw new Error("Unexpected sign-up session");
      const [created] = await tx
        .update(user)
        .set({ emailVerified: true })
        .where(
          and(
            eq(user.id, result.user.id),
            eq(user.email, proof.data.email),
            eq(user.emailVerified, false),
          ),
        )
        .returning({ id: user.id });
      if (!created) throw new Error("Invalid registration");
      await tx.insert(principal).values({ userId: created.id });
      await selfEvent(tx, created.id, "account.register");
      return reply(201);
    });
  }
}
