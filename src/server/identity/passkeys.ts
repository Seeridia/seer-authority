import { randomBytes } from "node:crypto";
import { APIError } from "better-auth/api";
import { and, desc, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { selfEvent } from "../admin/audit";
import { passkey, session } from "../db/auth-schema";
import { securityKey } from "../db/verification-schema";
import { flowId } from "../provider/browser-step";
import { digest } from "../provider/request";
import {
  type Auth,
  allowAttempts,
  consumeProof,
  cookieValue,
  currentMember,
  type Device,
  denied,
  type Identity,
  keyed,
  limited,
  lockMember,
  proofCookie,
  putProof,
  rejected,
  reply,
} from "./common";
import { pendingSignup } from "./github-pending";
import { afterFirstFactor, loginStep } from "./login";
import { privateHeaders } from "./private-session";
import {
  factorChanged,
  hasCredential,
  protectedChange,
  recentSetup,
  sensitiveFields,
  setupFields,
} from "./security";
import { frameVerification, validClientContext } from "./verification";

const credentialRef = (key: string, id: string) => `key_${keyed(key, `passkey.${id}`)}`;
const keyCookie = (id: string) => `__Host-seer.key.${id}`;
const ceremony = z.strictObject({
  id: flowId,
  nativeHash: z.string(),
  intent: z.discriminatedUnion("type", [
    z.strictObject({
      type: z.literal("register"),
      userId: z.string(),
      device: z.string(),
      version: z.number().int(),
      name: z.string(),
      setupProof: z.boolean(),
    }),
    z.strictObject({
      type: z.literal("login"),
      device: z.string().nullable(),
      flow: flowId.optional(),
      githubTicket: flowId.optional(),
      frameOrigin: z.string().optional(),
      parent: z.string().optional(),
    }),
  ]),
});
const browserResponse = z
  .object({
    id: z.string().regex(/^[\w-]{1,2048}$/),
    type: z.literal("public-key"),
    response: z.record(z.string(), z.unknown()),
  })
  .passthrough();
const assertion = browserResponse.extend({
  rawId: z.string(),
  clientExtensionResults: z.record(z.string(), z.unknown()),
  response: z.object({
    authenticatorData: z.string(),
    clientDataJSON: z.string(),
    signature: z.string(),
    userHandle: z.string().optional(),
  }),
});
const finish = z.strictObject({ id: flowId, response: browserResponse });
const register = z.strictObject({
  ...setupFields,
  name: z.string().trim().min(1).max(40).default("通行密钥"),
});
const remove = z.strictObject({ ...sensitiveFields, id: z.string().regex(/^key_[\w-]{43}$/) });

export async function listPasskeys(tx: Tx, key: string, userId: string) {
  const rows = await tx
    .select({ id: passkey.id, name: passkey.name, created: passkey.createdAt })
    .from(passkey)
    .where(eq(passkey.userId, userId))
    .orderBy(desc(passkey.createdAt));
  return rows.map((row) => ({
    id: credentialRef(key, row.id),
    name: row.name ?? "通行密钥",
    created: row.created?.toISOString().slice(0, 10),
  }));
}

// Better Auth measures freshness from session creation. An older device
// has just completed reauthentication at register-options. Keep
// that device binding and use a temporary server-only session for the two
// plugin calls. A failed call rolls back the helper session with the write.
async function onVerifiedDevice<T>(
  tx: Tx,
  auth: Auth,
  actor: Device,
  headers: Headers,
  call: (h: Headers) => Promise<T>,
) {
  const context = await auth.$context;
  const age = Date.now() - actor.device.createdAt.getTime();
  if (age + 180_000 < context.sessionConfig.freshAge * 1000) return call(headers);
  const h = await privateHeaders(auth, actor.member.id, tx);
  const temporary = await auth.api.getSession({ headers: h });
  if (
    !temporary ||
    temporary.user.id !== actor.member.id ||
    temporary.session.id === actor.device.id
  )
    throw new Error("Missing enrollment session");
  h.set("origin", headers.get("origin") ?? "");
  const challenge = headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((pair) => pair.startsWith(`${context.createAuthCookie("better-auth-passkey").name}=`));
  if (challenge) h.set("cookie", `${challenge}; ${h.get("cookie")}`);
  const result = await call(h);
  const removed = await tx
    .delete(session)
    .where(and(eq(session.userId, actor.member.id), eq(session.id, temporary.session.id)))
    .returning({ id: session.id });
  if (removed.length !== 1) throw new Error("Unconfirmed enrollment session retirement");
  return result;
}

// Give each tab a dedicated host-only cookie. Only a signed Better Auth
// challenge may be restored, and only inside its original one-time ceremony.
async function options(
  tx: Tx,
  app: Identity,
  req: Request,
  intent: z.infer<typeof ceremony>["intent"],
  actor?: Device,
) {
  const auth = app.scoped(tx);
  const api = auth.api;
  if (intent.type === "register" && !actor) return denied();
  const input =
    intent.type === "register" && actor
      ? await onVerifiedDevice(tx, auth, actor, req.headers, (headers) =>
          api.generatePasskeyRegistrationOptions({ headers, returnHeaders: true }),
        )
      : await api.generatePasskeyAuthenticationOptions({
          headers: new Headers({ origin: app.settings.origin }),
          returnHeaders: true,
        });
  // The pinned plugin uses the email as both of the visible WebAuthn
  // account labels. Preserve the opaque user handle and the signed challenge.
  if (actor && !actor.member.emailVerified && "user" in input.response) {
    input.response.user.name = actor.member.username ?? actor.member.name;
    input.response.user.displayName = actor.member.name;
  }
  const pair = input.headers
    .getSetCookie()
    .find((line) => line.includes("better-auth-passkey="))
    ?.split(";")[0];
  if (!pair) throw new Error("Missing WebAuthn challenge");
  const id = randomBytes(18).toString("base64url");
  const { token } = await putProof(
    tx,
    app.settings.secret,
    "passkey",
    id,
    { id, intent, nativeHash: digest(pair) },
    180_000,
  );
  const value = `${token}.${Buffer.from(pair).toString("base64url")}`;
  return reply(
    200,
    { id, options: input.response },
    new Headers({ "set-cookie": proofCookie(keyCookie(id), value) }),
  );
}

async function spend(app: Identity, req: Request, id: string) {
  const value = cookieValue(req.headers, keyCookie(id));
  const match = value?.match(/^([\w-]{43})\.([\w-]{1,2048})$/);
  if (!match?.[1] || !match[2]) return;
  const [, token, encoded] = match;
  const proof = await app.db.transaction((tx) => consumeProof(tx, "passkey", token, ceremony));
  const pair = Buffer.from(encoded, "base64url").toString("utf8");
  if (!proof || proof.data.id !== id || digest(pair) !== proof.data.nativeHash) return;
  const headers = new Headers({ origin: app.settings.origin });
  const existing = (req.headers.get("cookie") ?? "")
    .split(/;\s*/)
    .filter((v) => v && !v.startsWith("__Host-seer.key.") && !v.includes("better-auth-passkey="));
  headers.set("cookie", [pair, ...existing].join("; "));
  return { headers, intent: proof.data.intent };
}

export async function passkeyRequest(
  app: Identity,
  req: Request,
  action: string,
  raw: unknown,
): Promise<Response> {
  try {
    if (action === "passkey/register-options") {
      const input = register.safeParse(raw);
      if (!input.success) return rejected();
      return await protectedChange(app, req, raw, input.data, async (tx, actor) => {
        if ((await listPasskeys(tx, app.settings.secret, actor.member.id)).length >= 10)
          return rejected();
        return options(
          tx,
          app,
          req,
          {
            type: "register",
            userId: actor.member.id,
            device: actor.device.id,
            version: actor.p.securityVersion,
            name: input.data.name,
            setupProof: input.data.password === undefined,
          },
          actor,
        );
      });
    }
    if (action === "passkey/remove") {
      const input = remove.safeParse(raw);
      if (!input.success) return rejected();
      return await protectedChange(app, req, raw, input.data, async (tx, actor) => {
        if (!actor.member.emailVerified || !(await hasCredential(tx, actor.member.id)))
          return denied();
        const owned = await tx
          .select({ id: passkey.id })
          .from(passkey)
          .where(eq(passkey.userId, actor.member.id));
        const key = owned.find(
          (row) => credentialRef(app.settings.secret, row.id) === input.data.id,
        );
        if (!key) return denied();
        await tx
          .delete(passkey)
          .where(and(eq(passkey.userId, actor.member.id), eq(passkey.id, key.id)));
        await factorChanged(tx, app, actor);
        await selfEvent(tx, actor.member.id, "passkey.remove");
        return reply(200);
      });
    }
    if (action === "passkey/login-options") {
      const input = z
        .strictObject({ flow: flowId.optional(), githubTicket: flowId.optional() })
        .safeParse(raw);
      if (!input.success) return rejected();
      const { flow, githubTicket } = input.data;
      if (flow && githubTicket) return rejected();
      if (!(await allowAttempts(app, req, "passkey", "start", 60))) return limited();
      if (flow && !(await loginStep(app.db, app, req.headers, flow))) return denied();
      const previous = await app.auth.api.getSession({ headers: req.headers });
      return await app.db.transaction(async (tx) => {
        if (githubTicket) {
          const pending = await pendingSignup(tx, app, req.headers, githubTicket);
          if (!pending || pending.data.account) return rejected(400, "invalid_link");
        }
        return options(tx, app, req, {
          type: "login",
          device: previous?.session.id ?? null,
          flow,
          githubTicket,
          frameOrigin: frameVerification.getStore()?.origin,
          parent: frameVerification.getStore()?.parent,
        });
      });
    }
    if (action === "passkey/cancel") {
      const input = z.strictObject({ id: flowId }).safeParse(raw);
      if (!input.success || !(await spend(app, req, input.data.id))) return rejected();
      return reply(
        200,
        {},
        new Headers({ "set-cookie": proofCookie(keyCookie(input.data.id), "") }),
      );
    }
    if (!["passkey/register", "passkey/login"].includes(action)) return rejected(404);
    const input = finish.safeParse(raw);
    if (!input.success) return rejected();
    const { id, response } = input.data;
    const request = await spend(app, req, id);
    if (!request || action !== `passkey/${request.intent.type}`) return rejected();
    const { intent, headers } = request;
    const result = await app.db.transaction(async (tx) => {
      const auth = app.scoped(tx);
      if (intent.type === "register") {
        const actor = await currentMember(tx, app, req.headers);
        if (
          !actor ||
          actor.member.id !== intent.userId ||
          actor.device.id !== intent.device ||
          actor.p.securityVersion !== intent.version ||
          (intent.setupProof && !(await recentSetup(tx, app, actor)))
        )
          return denied();
        const [secondary] = await tx
          .select({ id: securityKey.id })
          .from(securityKey)
          .where(eq(securityKey.credentialId, response.id));
        if (secondary) return denied();
        await onVerifiedDevice(tx, auth, actor, headers, (h) =>
          auth.api.verifyPasskeyRegistration({
            headers: h,
            body: { response, name: intent.name, createSession: false },
          }),
        );
        await factorChanged(tx, app, actor);
        await selfEvent(tx, actor.member.id, "passkey.add");
        return reply(201);
      }
      const existing = await auth.api.getSession({ headers: req.headers });
      if ((existing?.session.id ?? null) !== intent.device) return denied();
      const match = eq(passkey.credentialID, response.id);
      const [key] = await tx
        .select({ userId: passkey.userId, id: passkey.id })
        .from(passkey)
        .where(match);
      if (!key) return denied();
      const actor = await lockMember(tx, key.userId);
      const [locked] = await tx.select({ id: passkey.id }).from(passkey).where(match).for("update");
      if (!actor || locked?.id !== key.id) return denied();
      const parsed = assertion.safeParse(response);
      if (!parsed.success || parsed.data.rawId !== response.id) return rejected();
      const frame = frameVerification.getStore();
      if (
        intent.frameOrigin !== frame?.origin ||
        intent.parent !== frame?.parent ||
        (frame &&
          (!intent.flow ||
            intent.flow !== frame.flow ||
            !validClientContext(parsed.data.response.clientDataJSON)))
      )
        return denied();
      const verified = await auth.api.verifyPasskeyAuthentication({
        headers,
        body: { response: parsed.data },
      });
      // Better Auth creates a session while verifying WebAuthn. It must never
      // reach the browser or survive this transaction, even when MFA is pending.
      if (verified.user.id !== actor.member.id) throw new Error("Unexpected credential owner");
      const removed = await tx
        .delete(session)
        .where(and(eq(session.userId, actor.member.id), eq(session.id, verified.session.id)))
        .returning({ id: session.id });
      if (removed.length !== 1) throw new Error("Missing provisional session");
      return afterFirstFactor(tx, app, actor, req, "passkey", {
        flow: intent.flow,
        previous: intent.device,
        githubTicket: intent.githubTicket,
      });
    });
    result.headers.append("set-cookie", proofCookie(keyCookie(id), ""));
    return result;
  } catch (err) {
    if (err instanceof APIError && err.statusCode < 500) return denied();
    throw err;
  }
}
