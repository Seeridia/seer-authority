import { randomBytes } from "node:crypto";
import { and, eq, inArray } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { currentTransaction } from "../access/transaction";
import { record } from "../admin/audit";
import { isPrivate } from "../admin/ingress";
import type { Settings } from "../authority";
import { readJson } from "../body";
import type { Database } from "../db";
import { pending } from "../db/schema";
import {
  allowAttempts,
  domainEmail,
  findIdentity,
  type Identity,
  limited,
  lockMember,
  username,
} from "../identity/common";
import { portalLogin } from "../identity/portal-events";
import type { Decision } from "../identity/totp";
import { factorFields, oneFactor, verifyFactor } from "../identity/verification";
import { authorization, canDeliver } from "./authorization";
import { closeStep, type Flow, flowId, readStep, saveStep } from "./browser-step";
import { signedFields, validateRequest } from "./request";
export type Incoming = {
  id: string;
  params: URLSearchParams;
  choose?: boolean;
  method?: Flow["method"];
  verifyKey?: (tx: Tx, userId: string, sessionId?: string) => Promise<Decision>;
  passwordLogin?: (tx: Tx, userId: string) => Promise<string>;
};
export type Dispatch = (
  req: Request,
  input: z.infer<typeof interaction>,
  loginUserId?: string,
) => Promise<Response>;

export const newFlow = (params: URLSearchParams): Incoming => ({
  id: randomBytes(18).toString("base64url"),
  params,
});

export function failure(code: string, status = 400) {
  return Response.json({ code }, { status, headers: { "Cache-Control": "private, no-store" } });
}

// Only the one-time handle crosses the UI boundary. The provider's signed query
// stays in a sealed, HttpOnly cookie. The server stores a single-use digest.
export async function navigate(
  db: Database,
  settings: Settings,
  response: Response,
  asJson: boolean,
) {
  const incoming = authorization.getStore();
  if (!incoming) return failure("invalid_flow");
  const headers = new Headers({ "Cache-Control": "private, no-store" });
  const result = response.headers.get("location") ? null : await response.json().catch(() => null);
  // Native MFA clears its provisional session. During a switch the browser
  // must keep the source session until the replacement has passed MFA.
  const switchingChallenge = incoming.switchFrom && result?.twoFactorRedirect === true;
  let ticket: string | undefined;
  for (const line of response.headers.getSetCookie()) {
    // Scope the native challenge cookie to this authorization tab. Another
    // pending login in the same browser must not take ownership of it.
    if (line.startsWith("__Secure-seer.two_factor=")) ticket = line.split(";")[0];
    else if (!switchingChallenge || !line.startsWith("__Secure-seer.session_token="))
      headers.append("set-cookie", line);
  }
  const waiting =
    result?.twoFactorRedirect === true && ticket && result.twoFactorMethods?.includes("totp");
  const destination: unknown = waiting
    ? `/challenge?${incoming.params.toString()}`
    : (response.headers.get("location") ?? result?.url);
  if (typeof destination !== "string") {
    if (
      incoming.throttled ||
      response.status === 429 ||
      result?.code === "TOO_MANY_ATTEMPTS_REQUEST_NEW_CODE"
    ) {
      const limited = failure("rate_limited", 429);
      limited.headers.set("Retry-After", response.headers.get("Retry-After") ?? "60");
      return limited;
    }
    if (incoming.challengeFailed || (incoming.nativeChallenge && result?.code === "INVALID_CODE")) {
      incoming.retry = true;
      return failure("invalid_challenge", 403);
    }
    if (incoming.denied || result?.code === "INVALID_EMAIL_OR_PASSWORD") {
      incoming.retry = !incoming.denied;
      return failure("invalid_credentials", 401);
    }
    if (response.status >= 500) return failure("unavailable", 503);
    return failure("expired_flow", 403);
  }
  const destinationUrl = new URL(destination, settings.origin);
  if (destinationUrl.searchParams.has("code") && !(await canDeliver(db, incoming)))
    incoming.denied = true;
  const target = new URL(
    incoming.denied ? (incoming.params.get("redirect_uri") ?? "") : destination,
    settings.origin,
  );
  if (incoming.denied) {
    target.searchParams.set("error", "access_denied");
    target.searchParams.set("state", incoming.params.get("state") ?? "");
    target.searchParams.set("iss", `${settings.origin}/api/auth`);
  }
  const id = incoming.id;
  let location: string;
  if (target.origin === settings.origin) {
    const query = target.search.slice(1);
    if (!["/sign-in", "/consent", "/challenge"].includes(target.pathname))
      return failure("invalid_flow");
    if (waiting && !incoming.snapshot) return failure("access_denied", 403);
    const data: Flow = {
      id,
      query,
      choose: incoming.choose,
      method: target.pathname === "/sign-in" ? incoming.method : undefined,
      snapshot: waiting ? incoming.snapshot : undefined,
      stage:
        target.pathname === "/sign-in"
          ? "login"
          : target.pathname === "/challenge"
            ? "totp"
            : "consent",
      ticket: waiting ? ticket : undefined,
    };
    const cookie = await saveStep(db, settings.secret, data, asJson);
    if (!cookie) return failure("expired_flow", 403);
    headers.append("set-cookie", cookie);
    location = `${settings.origin + target.pathname}?flow=${id}`;
  } else {
    if (target.origin + target.pathname !== incoming.params.get("redirect_uri"))
      return failure("invalid_flow");
    if (
      target.hash ||
      target.username ||
      target.password ||
      target.searchParams.get("state") !== incoming.params.get("state") ||
      target.searchParams.get("iss") !== `${settings.origin}/api/auth` ||
      target.searchParams.has("error") === target.searchParams.has("code")
    )
      return failure("invalid_flow");
    headers.append("set-cookie", closeStep(id));
    location = target.href;
  }
  if (asJson) return Response.json({ location }, { headers });
  headers.set("location", location);
  return new Response(null, { status: 302, headers });
}

// Both a cancelled provider round trip and a cancellation in our own UI
// must retire the same one-use step and any outstanding nonce reservation.
// Callers revalidate the client and claim the sealed step before entering.
export async function denyInteraction(
  { db, settings }: Pick<Identity, "db" | "settings">,
  step: NonNullable<Awaited<ReturnType<typeof readStep>>>,
  asJson: boolean,
) {
  const id = step.flow.id;
  const query = signedFields(new URLSearchParams(step.flow.query));
  const params = new URLSearchParams(query);
  await step.finish();
  await db
    .update(pending)
    .set({ state: "denied" })
    .where(and(eq(pending.id, id), inArray(pending.state, ["pending", "verified", "selecting"])));
  return authorization.run({ id, params, denied: true }, () =>
    navigate(db, settings, Response.redirect(query.redirect_uri), asJson),
  );
}

const interaction = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("cancel"), flow: flowId }),
  z.strictObject({ action: z.literal("switch"), flow: flowId }),
  z.strictObject({ action: z.literal("totp"), flow: flowId, ...factorFields }).refine(oneFactor),
  z.strictObject({
    action: z.literal("login"),
    flow: flowId,
    email: z.union([domainEmail, username]),
    password: z.string().min(1).max(128),
  }),
  z.strictObject({
    action: z.literal("consent"),
    flow: flowId,
    accept: z.boolean(),
    shareProfile: z.boolean().optional(),
  }),
]);

export async function interact(app: Identity, req: Request, dispatch: Dispatch) {
  const { db, settings } = app;
  if (req.headers.get("origin") !== settings.origin) return failure("forbidden", 403);
  const input = interaction.safeParse(await readJson(req, 16384));
  if (!input.success) return failure("invalid_request");
  const data = input.data;
  const step = await readStep(db, settings.secret, req.headers, data.flow);
  if (
    !step ||
    (data.action !== "cancel" && data.action !== "switch" && step.flow.stage !== data.action)
  )
    return failure("expired_flow", 403);
  const { flow } = step;
  const params = new URLSearchParams(flow.query);
  const query = signedFields(params);
  if (
    !(await validateRequest(
      db,
      new URLSearchParams(query),
      isPrivate(settings, req.headers),
      settings.catalog,
    )) ||
    (data.action !== "switch" && !(await step.claim()))
  )
    return failure("expired_flow", 403);
  if (data.action === "switch") {
    // Keep the nonce reserved. The old account can no longer consent, and
    // a fresh primary proof must bind this request to its next subject.
    if (flow.stage === "login" || flow.ticket) return failure("expired_flow", 403);
    return db.transaction(async (tx) => {
      const session = await app.scoped(tx).api.getSession({ headers: req.headers });
      if (!session) return failure("expired_flow", 403);
      const current = await currentTransaction(
        tx,
        {
          userId: session.user.id,
          sessionId: session.session.id,
          clientId: query.client_id,
        },
        { id: flow.id, nonce: query.nonce, query },
        undefined,
        settings.catalog,
      );
      if (current?.flow.state !== (flow.stage === "consent" ? "verified" : "pending"))
        return failure("expired_flow", 403);
      const old = await readStep(tx, settings.secret, req.headers, flow.id);
      if (!old || !(await old.claim())) return failure("expired_flow", 403);
      const { id } = newFlow(params);
      const cookie = await saveStep(
        tx,
        settings.secret,
        { id, query: flow.query, stage: "login" },
        false,
      );
      if (!cookie) return failure("expired_flow", 403);
      await tx
        .update(pending)
        .set({ id, state: "selecting", verifiedAt: null })
        .where(eq(pending.id, flow.id));
      await old.finish();
      const headers = new Headers({
        "cache-control": "private, no-store",
        "set-cookie": closeStep(flow.id),
      });
      headers.append("set-cookie", cookie);
      return Response.json({ location: `${settings.origin}/sign-in?flow=${id}` }, { headers });
    });
  }
  if (data.action === "cancel") return denyInteraction(app, step, true);
  let loginUserId: string | undefined;
  if (data.action === "login") {
    const found = await findIdentity(db, data.email);
    if (!(await allowAttempts(app, req, "login", found?.id ?? data.email, 8))) {
      await step.finish();
      return limited();
    }
    if (!found) {
      await (await app.auth.$context).password.hash(data.password);
      await record(db, { action: "login", decision: "denied", reason: "invalid_credentials" });
      await step.retry();
      return failure("invalid_credentials", 401);
    }
    loginUserId = found.id;
    data.email = found.email;
  }
  const headers = new Headers({
    cookie: flow.ticket ?? req.headers.get("cookie") ?? "",
    "user-agent": req.headers.get("user-agent")?.slice(0, 512) ?? "",
    origin: settings.origin,
    accept: "application/json",
    "content-type": "application/json",
  });
  // The issuer may narrow a signed request. Never accept scope strings from the browser.
  const grantedScope =
    data.action === "consent" && data.accept && data.shareProfile === false
      ? query.scope
          .split(" ")
          .filter((scope) => scope !== "profile")
          .join(" ")
      : undefined;
  const body =
    data.action === "login"
      ? { email: data.email, password: data.password }
      : data.action === "totp"
        ? flow.ticket
          ? { code: data.code }
          : { postLogin: true }
        : { accept: data.accept, scope: grantedScope };
  const path =
    data.action === "login"
      ? "/sign-in/email"
      : data.action === "totp"
        ? flow.ticket
          ? data.securityKey
            ? "/two-factor/verify-security-key"
            : "/two-factor/verify-totp"
          : "/oauth2/continue"
        : "/oauth2/consent";
  // Only postLogin has the final subject after any native MFA challenge.
  // Queue the alert in its transaction and forward the notice cookie on success.
  const notices = new Headers();
  async function passwordLogin(tx: Tx, userId: string) {
    const actor = await lockMember(tx, userId);
    if (!actor) throw new Error("Missing login subject");
    return portalLogin(tx, app, actor, req.headers, notices);
  }
  return authorization.run(
    {
      id: flow.id,
      params,
      grantedScope,
      nativeChallenge: !!flow.ticket,
      // Never forward a browser-supplied verdict to Better Auth. The session
      // hook or the existing grant transaction verifies this exact assertion.
      verifyKey:
        data.action === "totp" && data.securityKey
          ? (tx, userId, sessionId) =>
              verifyFactor(
                tx,
                settings,
                userId,
                data,
                flow.ticket
                  ? ["native-login", flow.id, flow.snapshot?.version ?? null]
                  : ["oauth-step", flow.id, sessionId ?? null],
              )
          : undefined,
      snapshot: flow.snapshot,
      passwordLogin: data.action === "login" || flow.ticket ? passwordLogin : undefined,
    },
    async () => {
      const response = await dispatch(
        new Request(`${settings.origin}/api/auth${path}`, {
          method: "POST",
          headers,
          body: JSON.stringify({ ...body, oauth_query: flow.query }),
        }),
        data,
        loginUserId,
      );
      if (
        (data.action === "login" || flow.ticket) &&
        !response.ok &&
        response.status >= 400 &&
        response.status < 500
      ) {
        await record(db, {
          action: "login",
          decision: "denied",
          target: loginUserId ?? flow.snapshot?.userId,
          resource: "password",
          reason: flow.ticket ? "invalid_factor" : "invalid_credentials",
        });
      }
      const result = await navigate(db, settings, response, true);
      if (result.ok) {
        for (const cookie of notices.getSetCookie()) result.headers.append("set-cookie", cookie);
      }
      if (authorization.getStore()?.retry) await step.retry();
      else await step.finish();
      return result;
    },
  );
}
