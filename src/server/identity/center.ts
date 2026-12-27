import { AsyncLocalStorage } from "node:async_hooks";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { authorization } from "../provider/authorization";
import { usableIdentity } from "./address";

// This Better Auth API has no path, body or public caller. Only an already
// verified subject in the current database transaction may mint a cookie.
export const confirmed = new AsyncLocalStorage<{ id: string; tx?: Tx }>();
export const centerSession = {
  id: "center-session",
  endpoints: {
    // Internal dispatch only. Keep Better Auth's signed two-factor cookie,
    // one-use primary ticket, failure budget and OAuth continuation hooks.
    verifySecurityKey: createAuthEndpoint(
      "/two-factor/verify-security-key",
      { method: "POST", body: z.strictObject({ oauth_query: z.string() }) },
      async (ctx) => {
        const flow = authorization.getStore();
        if (
          !flow?.nativeChallenge ||
          !flow.snapshot ||
          !flow.verifyKey ||
          flow.params.toString() !== ctx.body.oauth_query
        )
          throw new APIError("FORBIDDEN");
        const adapter = ctx.context.internalAdapter;
        const cookie = ctx.context.createAuthCookie("two_factor");
        const ticket = await ctx.getSignedCookie(cookie.name, ctx.context.secret);
        if (typeof ticket !== "string" || !ticket.startsWith("2fa-"))
          throw new APIError("UNAUTHORIZED");
        const pending = await adapter.findVerificationValue(ticket);
        if (!pending || pending.value !== flow.snapshot.userId || pending.expiresAt <= new Date())
          throw new APIError("UNAUTHORIZED");
        const user = await adapter.findUserById(pending.value);
        if (!user || !("twoFactorEnabled" in user) || user.twoFactorEnabled !== true)
          throw new APIError("UNAUTHORIZED");
        const identifier = `2fa-attempts-${ticket}`;
        const budget = await adapter.consumeVerificationValue(identifier);
        if (!budget || !/^[0-4]$/.test(budget.value)) {
          await adapter.consumeVerificationValue(ticket);
          flow.throttled = true;
          throw new APIError("TOO_MANY_REQUESTS");
        }
        // allowNewSession checks the live version and consumes the assertion
        // under the same account lock before a session can be inserted.
        const session = await adapter.createSession(user.id).catch(async (error) => {
          if (flow.challengeFailed && !flow.throttled)
            await adapter.createVerificationValue({
              identifier,
              value: String(Number(budget.value) + 1),
              expiresAt: pending.expiresAt,
            });
          throw error;
        });
        if (!session || flow.authenticatedFactor !== user.id)
          throw new Error("Unconfirmed security key session");
        const consumed = await adapter.consumeVerificationValue(ticket);
        if (consumed?.value !== user.id || consumed.expiresAt <= new Date())
          throw new Error("Concurrent authentication");
        await setSessionCookie(ctx, { session, user });
        return ctx.json({ ok: true });
      },
    ),
    issueVerifiedSession: createAuthEndpoint(
      { method: "POST", metadata: { SERVER_ONLY: true } },
      async (ctx) => {
        const proof = confirmed.getStore();
        if (!proof) throw new APIError("FORBIDDEN");
        const { id, tx } = proof;
        const account = await ctx.context.internalAdapter.findUserById(id);
        if (!account || !(await usableIdentity(tx, account))) throw new APIError("FORBIDDEN");
        const session = await ctx.context.internalAdapter.createSession(id);
        if (!session) throw new APIError("FORBIDDEN");
        await setSessionCookie(ctx, { session, user: account });
        return ctx.json({ ok: true, sessionId: session.id });
      },
    ),
  },
};
