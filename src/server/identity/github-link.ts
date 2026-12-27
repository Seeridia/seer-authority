import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { selfEvent } from "../admin/audit";
import { account, verification } from "../db/auth-schema";
import { flowId } from "../provider/browser-step";
import { denyInteraction } from "../provider/flow";
import { githubBound } from "./address";
import {
  allowAttempts,
  consumeProof,
  cookieValue,
  currentMember,
  type Device,
  denied,
  type Identity,
  inspectProof,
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
import type { GithubProvider } from "./github";
import {
  attachGithub,
  beginSignup,
  githubOwner,
  loginContext,
  sameBrowser,
} from "./github-pending";
import { signupRequest } from "./github-signup";
import { afterFirstFactor, loginStep } from "./login";
import { enqueue } from "./outbox";
import { factorChanged, hasCredential, protectedChange, sensitiveFields } from "./security";

export { githubBound } from "./address";

const binding = z.strictObject({
  userId: z.string(),
  device: z.string(),
  version: z.number().int(),
});
const invitation = binding.extend({ subject: z.string().regex(/^[1-9]\d{0,19}$/) });
const request = z.discriminatedUnion("kind", [
  loginContext.extend({ kind: z.literal("login") }),
  binding.extend({ kind: z.literal("link") }),
]);
const startFields = z.union([
  z.strictObject({ link: z.literal(true), ...sensitiveFields }),
  z.strictObject({ flow: flowId.optional() }),
]);
const stateFor = (key: string, token: string) => keyed(key, `github.state.${token}`);
const verifierFor = (key: string, token: string) => keyed(key, `github.verifier.${token}`);
const cookie = (state: string) => `__Host-seer.github.${state}`;
const owned = (userId: string) => and(eq(account.providerId, "github"), eq(account.userId, userId));
async function start(
  tx: Tx,
  key: string,
  provider: GithubProvider,
  payload: z.infer<typeof request>,
) {
  const { token } = await putProof(tx, key, "github", randomUUID(), payload, 300_000);
  const state = stateFor(key, token);
  const location = await provider.authorize(state, verifierFor(key, token));
  if (location.origin !== "https://github.com" || location.pathname !== "/login/oauth/authorize")
    return unavailable();
  const h = new Headers({ "set-cookie": proofCookie(cookie(state), token, 300) });
  return reply(200, { location: location.href }, h);
}
function matches(actor: Device | undefined, proof: z.infer<typeof binding>): actor is Device {
  return (
    !!actor &&
    actor.member.id === proof.userId &&
    actor.device.id === proof.device &&
    actor.p.securityVersion === proof.version
  );
}
async function bind(tx: Tx, app: Identity, actor: Device, subject: string) {
  if (!(await attachGithub(tx, actor.member.id, subject))) return denied();
  await factorChanged(tx, app, actor);
  return reply(200, { location: "/account/security" });
}

export async function githubRequest(app: Identity, req: Request, action: string, raw: unknown) {
  const { github, secret } = app.settings;
  if (action === "github/unlink") {
    const input = z.strictObject(sensitiveFields).safeParse(raw);
    if (!input.success) return rejected();
    return protectedChange(app, req, raw, input.data, async (tx, actor) => {
      if (!actor.member.emailVerified || !(await hasCredential(tx, actor.member.id)))
        return denied();
      const [removed] = await tx
        .delete(account)
        .where(owned(actor.member.id))
        .returning({ subject: account.accountId });
      if (!removed) return denied();
      // Other browsers may still hold proofs from before this subject was
      // linked. Only these two namespaces contain our JSON link payloads.
      await tx.delete(verification).where(sql`
        CASE WHEN ${verification.identifier} LIKE 'seer.github-signup.%'
               OR ${verification.identifier} LIKE 'seer.confirm-github.%'
          THEN ${verification.value}::jsonb ->> 'subject'
        END = ${removed.subject}
      `);
      await factorChanged(tx, app, actor);
      await selfEvent(tx, actor.member.id, "github.unlink");
      return reply(200);
    });
  }
  if (!github) return unavailable();
  if (action === "github/start") {
    const input = startFields.safeParse(raw);
    if (!input.success) return rejected();
    if ("link" in input.data) {
      return protectedChange(app, req, raw, input.data, async (tx, actor) => {
        if (await githubBound(tx, actor.member.id)) return denied();
        return start(tx, secret, github, {
          kind: "link",
          userId: actor.member.id,
          device: actor.device.id,
          version: actor.p.securityVersion,
        });
      });
    }
    const { flow } = input.data;
    if (!(await allowAttempts(app, req, "github", "start", 60))) return limited();
    if (flow && !(await loginStep(app.db, app, req.headers, flow))) return denied();
    const signed = await app.auth.api.getSession({ headers: req.headers });
    return app.db.transaction(async (tx) => {
      const prior = signed && (await currentMember(tx, app, req.headers));
      if (signed && prior?.device.id !== signed.session.id) return denied();
      return start(tx, secret, github, {
        kind: "login",
        flow,
        previous: prior?.device.id ?? null,
        previousVersion: prior?.p.securityVersion ?? null,
      });
    });
  }
  if (action === "github/confirm") {
    const input = z.strictObject({ token: secretToken }).safeParse(raw);
    if (!input.success) return rejected();
    const { token } = input.data;
    return app.db.transaction(async (tx) => {
      const actor = await currentMember(tx, app, req.headers);
      const pending = await inspectProof(tx, "confirm-github", token, invitation);
      if (!pending) return rejected(400, "invalid_link");
      if (!matches(actor, pending.data)) return denied();
      const proof = await consumeProof(tx, "confirm-github", token, invitation);
      if (!proof || !matches(actor, proof.data)) return rejected(400, "invalid_link");
      return bind(tx, app, actor, proof.data.subject);
    });
  }
  return signupRequest(app, req, action, raw);
}

// GitHub declares RFC 9207 support. Validate the decoded issuer on both
// success and error responses before spending the browser's one-time proof.
const githubResponse = z.strictObject({
  iss: z.literal("https://github.com/login/oauth"),
  state: secretToken,
});
const callback = z.union([
  githubResponse.extend({ code: z.string().trim().min(1).max(512) }),
  githubResponse.extend({
    error: z.string().max(128),
    error_description: z.string().max(1024).optional(),
    error_uri: z.string().max(2048).optional(),
  }),
]);

export async function githubCallback(app: Identity, req: Request) {
  const { secret, github } = app.settings;
  const params = new URL(req.url).searchParams;
  const headers = new Headers({
    "cache-control": "private, no-store",
    "referrer-policy": "no-referrer",
  });
  function redirect(location: string) {
    headers.set("location", location);
    return new Response(null, { status: 303, headers });
  }
  const fail = () => redirect("/sign-in/github?result=failed");
  const input = callback.safeParse(Object.fromEntries(params));
  if (!github || !input.success || params.size !== new Set(params.keys()).size) return fail();
  const { state } = input.data;
  const token = cookieValue(req.headers, cookie(state));
  if (!token || !secretToken.safeParse(token).success || stateFor(secret, token) !== state)
    return fail();
  headers.append("set-cookie", proofCookie(cookie(state), ""));
  // Spend the request even on a denied or indeterminate exchange. Never hold
  // the account lock while fetching from the remote provider.
  const proof = await app.db.transaction((tx) => consumeProof(tx, "github", token, request));
  if (!proof) return fail();
  const pending = proof.data;
  if ("error" in input.data) {
    if (pending.kind === "login" && pending.flow) {
      const flow = pending.flow;
      const step = await loginStep(app.db, app, req.headers, flow);
      if (step?.step.flow.method === "github" && (await step.step.claim())) {
        const result = await denyInteraction(app, step.step, false);
        const location = result.headers.get("location");
        if (!location) return fail();
        for (const line of result.headers.getSetCookie()) headers.append("set-cookie", line);
        return redirect(location);
      }
      if (step) return redirect(`/sign-in?flow=${flow}`);
    }
    return redirect("/sign-in/github?result=cancel");
  }
  try {
    const {
      id: subject,
      email,
      login,
    } = await github.identify(input.data.code, verifierFor(secret, token));
    if (!/^[1-9]\d{0,19}$/.test(subject) || proof.expiresAt.getTime() <= Date.now()) return fail();
    const result = await app.db.transaction(async (tx) => {
      if (pending.kind === "link") {
        const actor = await currentMember(tx, app, req.headers);
        if (!matches(actor, pending) || (await githubBound(tx, actor.member.id))) return denied();
        if (email) return bind(tx, app, actor, subject);
        if (!app.settings.mailer) return unavailable();
        const confirm = await putProof(
          tx,
          secret,
          "confirm-github",
          actor.member.id,
          {
            ...binding.parse({
              userId: pending.userId,
              device: pending.device,
              version: pending.version,
            }),
            subject,
          },
          300_000,
        );
        await enqueue(
          tx,
          secret,
          {
            kind: "github",
            to: actor.member.email,
            url: `${app.settings.origin}/account/confirm-github#token=${confirm.token}`,
          },
          confirm,
        );
        return reply(202, { location: "/sign-in/github?result=verify" });
      }
      if (!(await sameBrowser(tx, app, req.headers, pending))) return denied();
      // A provider email is never a lookup key, a contact address or a link.
      const linked = await githubOwner(tx, subject);
      if (!linked) {
        if (pending.flow && !(await loginStep(tx, app, req.headers, pending.flow))) return denied();
        const { flow, previous, previousVersion } = pending;
        return beginSignup(tx, app, {
          subject,
          login: login ?? null,
          flow,
          previous,
          previousVersion,
        });
      }
      const actor = await lockMember(tx, linked.userId);
      const current = await githubOwner(tx, subject);
      if (!actor || current?.id !== linked.id) return denied();
      return afterFirstFactor(tx, app, actor, req, "github", pending);
    });
    if (!result.ok) return fail();
    const next = await result.json();
    for (const line of result.headers.getSetCookie()) headers.append("set-cookie", line);
    return redirect(next.location);
  } catch {
    return fail();
  }
}
