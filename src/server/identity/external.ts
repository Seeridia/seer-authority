import { randomBytes, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { record } from "../admin/audit";
import { acceptTest, finishTest, testContext } from "../admin/connection-test";
import { flowId } from "../provider/browser-step";
import { denyInteraction } from "../provider/flow";
import {
  allowAttempts,
  consumeProof,
  cookieValue,
  currentMember,
  denied,
  type Identity,
  keyed,
  limited,
  lockMember,
  proofCookie,
  putProof,
  rejected,
  reply,
  secretToken,
  unavailable,
} from "./common";
import { connectionVersion } from "./connection-policy";
import {
  attach,
  beginLink,
  clearLink,
  connectionId,
  lockSubject,
  loginContext,
  owner,
  pendingLink,
  sameBrowser,
  spendLink,
} from "./link-proof";
import { afterFirstFactor, loginStep } from "./login";
import { type Connection, connections, validAuthorization, validateCallback } from "./providers";
import { registerVerified } from "./registration";

const request = loginContext.extend({
  id: connectionId,
  version: z.string(),
  clientId: z.string().optional(),
  purpose: z.enum(["login", "verify", "link", "test"]),
  linkTicket: flowId.optional(),
  test: testContext.optional(),
});
type RequestData = z.infer<typeof request>;
const cookie = (state: string) => `__Host-seer.external.${state}`;
const material = (secret: string, id: string, token: string) => {
  const field = (name: string) => keyed(secret, `external.${id}.${name}.${token}`);
  return { state: field("state"), verifier: field("verifier"), nonce: field("nonce") };
};

async function start(app: Identity, c: Connection, intent: RequestData) {
  if (!c.provider) return unavailable();
  const { secret } = app.settings;
  const { token } = await app.db.transaction((tx) =>
    putProof(tx, secret, "external", randomUUID(), request.parse(intent), 300_000),
  );
  const { state, verifier, nonce } = material(secret, c.id, token);
  const url = await c.provider.authorize(state, verifier, nonce);
  if (!validAuthorization(c, url) || url.searchParams.get("state") !== state) return unavailable();
  const headers = new Headers({
    "set-cookie": proofCookie(cookie(state), token, 300),
    "cache-control": "no-store",
    "referrer-policy": "no-referrer",
  });
  if (intent.purpose === "test") {
    headers.set("location", url.href);
    return new Response(null, { status: 303, headers });
  }
  return reply(200, { location: url.href }, headers);
}

export async function testRedirect(app: Identity, req: Request, id: string) {
  const c = connections(app.settings).find((c) => c.id === id && c.status === "ready");
  const params = new URL(req.url).searchParams;
  const ticket = secretToken.safeParse(params.get("ticket"));
  if (!c || params.size !== 1 || !ticket.success) return rejected(404);
  const test = await acceptTest(app, c, ticket.data);
  if (!test) return denied();
  return start(app, c, {
    id,
    purpose: "test",
    version: c.revision,
    previous: null,
    previousVersion: null,
    test,
  });
}

const startFields = z.union([
  z.strictObject({ flow: flowId.optional() }),
  z.strictObject({ linkTicket: flowId }),
]);
export async function externalStart(
  app: Identity,
  req: Request,
  id: string,
  raw: unknown,
  authorize = false,
) {
  const c = connections(app.settings).find((c) => c.id === id && c.status === "ready");
  if (!c) return id === "github" ? unavailable() : rejected(404);
  const input = startFields.safeParse(raw);
  if (!input.success) return rejected();
  if (!(await allowAttempts(app, req, "external", id, 60))) return limited();
  const intent = await app.db.transaction(async (tx): Promise<RequestData | undefined> => {
    const signed = await app.scoped(tx).api.getSession({ headers: req.headers });
    const prior = signed && (await currentMember(tx, app, req.headers));
    if (signed && prior?.device.id !== signed.session.id) return;
    const linkTicket = "linkTicket" in input.data ? input.data.linkTicket : undefined;
    const pending = linkTicket ? await pendingLink(tx, app, req.headers, linkTicket) : undefined;
    if (
      linkTicket &&
      (!pending ||
        pending.data.subject ||
        !!pending.data.account !== authorize ||
        (authorize
          ? pending.data.operation !== "link" || pending.data.target !== id
          : pending.data.target === id))
    )
      return;
    const flow = "flow" in input.data ? input.data.flow : pending?.data.flow;
    const step = flow ? await loginStep(tx, app, req.headers, flow) : undefined;
    if (flow && !step) return;
    const clientId = step?.clientId;
    const version = await connectionVersion(tx, app.settings, id, clientId);
    if (!version) return;
    return {
      id,
      version,
      flow,
      clientId,
      purpose: authorize ? "link" : linkTicket ? "verify" : "login",
      linkTicket,
      previous: prior?.device.id ?? null,
      previousVersion: prior?.p.securityVersion ?? null,
    };
  });
  return intent ? start(app, c, intent) : denied();
}

async function register(tx: Tx) {
  for (let i = 0; i < 4; i++) {
    const handle = `user_${randomBytes(8).toString("hex")}`;
    try {
      return await registerVerified(tx, handle);
    } catch (e) {
      if (!(e instanceof Response) || e.status !== 409) throw e;
    }
  }
  throw new Error("Username allocation unavailable");
}

async function validContext(tx: Tx, app: Identity, req: Request, data: RequestData) {
  if (!(await sameBrowser(tx, app, req.headers, data))) return false;
  const step = data.flow ? await loginStep(tx, app, req.headers, data.flow) : undefined;
  return (
    (!data.flow || !!step) &&
    step?.clientId === data.clientId &&
    data.version === (await connectionVersion(tx, app.settings, data.id, data.clientId))
  );
}

async function resolve(
  tx: Tx,
  app: Identity,
  req: Request,
  c: Connection,
  data: RequestData,
  subject: string,
  login?: string,
) {
  if (!(await validContext(tx, app, req, data))) return denied();
  const pending = data.linkTicket
    ? await pendingLink(tx, app, req.headers, data.linkTicket)
    : undefined;
  if (data.linkTicket && (!pending || pending.data.flow !== data.flow)) return denied();
  await lockSubject(tx, c.providerId, subject);
  const linked = await owner(tx, c.providerId, subject);
  if (data.purpose === "link") {
    if (
      !pending?.data.account ||
      pending.data.target !== c.id ||
      pending.data.operation !== "link" ||
      pending.data.subject ||
      !(await spendLink(tx, pending))
    )
      return denied();
    if (linked) return rejected(409, "identity_taken");
    const result = await beginLink(tx, app, { ...pending.data, subject, login }, pending.expiresAt);
    result.headers.append("set-cookie", clearLink(pending.data.id));
    return result;
  }
  // Only ordinary login can create a user. Reauthorizing the original identity
  // must prove a binding that already exists, even when both emails match.
  if (!linked && data.purpose !== "login") return denied();
  const userId = linked?.userId ?? (await register(tx));
  const link = linked ?? (await attach(tx, c, userId, subject));
  const actor = await lockMember(tx, userId);
  if (!actor || !link || (await owner(tx, c.providerId, subject))?.id !== link.id) throw denied();
  const result = await afterFirstFactor(tx, app, actor, req, c.id, {
    previous: data.previous,
    previousVersion: data.previousVersion,
    flow: data.linkTicket ? undefined : data.flow,
    linkTicket: data.linkTicket,
    source: { id: c.id, accountId: link.id, version: data.version },
  });
  if (!result.ok) throw result;
  return result;
}

export async function externalCallback(app: Identity, req: Request, id: string) {
  const headers = new Headers({
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
  });
  const redirect = (location: string) => {
    headers.set("location", location);
    return new Response(null, { status: 303, headers });
  };
  const c = connections(app.settings).find((c) => c.id === id && c.status === "ready");
  if (!c?.provider) return rejected(404);
  let statusPage = id === "github" ? "/sign-in/github" : "/sign-in/link";
  const fail = (reason = "failed") => redirect(`${statusPage}?result=${reason}`);
  const input = validateCallback(c, new URL(req.url).searchParams);
  if (!input) return fail();
  const token = cookieValue(req.headers, cookie(input.state));
  if (!token || !secretToken.safeParse(token).success) return fail();
  const { secret } = app.settings;
  const { state, verifier, nonce } = material(secret, id, token);
  if (state !== input.state) return fail();
  headers.append("set-cookie", proofCookie(cookie(state), ""));
  // Claim once, then exchange outside the transaction. A retry needs a fresh authorization.
  const proof = await app.db.transaction((tx) => consumeProof(tx, "external", token, request));
  if (!proof || proof.data.id !== id) return fail();
  const { data } = proof;
  if (data.linkTicket) statusPage = "/sign-in/link";
  if (data.purpose === "test" && (!data.test || data.version !== c.revision)) return fail();
  const reportFailure = async (stage: "identify" | "callback") => {
    if (data.test) return finishTest(app, c, data.test, false, headers);
    await record(app.db, {
      action: "login",
      decision: "denied",
      reason: "external_failed",
      resource: id,
    });
    // The external proof is spent. Only a still-bound login step can start a fresh attempt.
    if (
      stage === "identify" &&
      data.purpose === "login" &&
      data.flow &&
      proof.expiresAt > new Date() &&
      (await app.db.transaction((tx) => validContext(tx, app, req, data)))
    )
      return redirect(`/sign-in?flow=${data.flow}&failed=${data.id}`);
    return fail();
  };
  try {
    if (
      data.purpose !== "test" &&
      data.version !== (await connectionVersion(app.db, app.settings, id, data.clientId))
    )
      return fail();
    if (!input.code) {
      if (data.test) return finishTest(app, c, data.test, false, headers);
      if (data.purpose === "login" && data.flow) {
        const step = await loginStep(app.db, app, req.headers, data.flow);
        if (step?.step.flow.method === id && (await step.step.claim())) {
          const result = await denyInteraction(app, step.step, false);
          const location = result.headers.get("location");
          if (!location) return fail();
          for (const line of result.headers.getSetCookie()) headers.append("set-cookie", line);
          return redirect(location);
        }
        if (step) return redirect(`/sign-in?flow=${data.flow}`);
      }
      return fail("cancel");
    }
    const identity = await c.provider.identify(input.code, verifier, nonce).catch(() => undefined);
    if (!identity) return reportFailure("identify");
    const { id: subject, login, email } = identity;
    if (
      proof.expiresAt <= new Date() ||
      !subject ||
      subject.length > 255 ||
      /\p{Cc}/u.test(subject) ||
      (id === "github" && !/^[1-9]\d{0,19}$/.test(subject))
    )
      return reportFailure("identify");
    if (data.test) return finishTest(app, c, data.test, true, headers);
    // Keep only a display hint in the short-lived confirmation. Email
    // never participates in identity matching or local verification.
    const hint =
      data.purpose === "link" ? (login ?? email?.replace(/^(.).*@/u, "$1•••@")) : undefined;
    const result = await app.db.transaction((tx) => resolve(tx, app, req, c, data, subject, hint));
    if (!result.ok) return fail(result.status === 409 ? "occupied" : "failed");
    const next = await result.json();
    for (const line of result.headers.getSetCookie()) headers.append("set-cookie", line);
    return redirect(next.location);
  } catch {
    return reportFailure("callback");
  }
}
