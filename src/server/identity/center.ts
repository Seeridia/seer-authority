import { AsyncLocalStorage } from "node:async_hooks";
import { APIError, createAuthEndpoint } from "better-auth/api";
import { setSessionCookie } from "better-auth/cookies";
import type { Tx } from "../access/eligibility";
import { usableIdentity } from "./address";

// This Better Auth API has no path, body or public caller. Only an already
// verified subject in the current database transaction may mint a cookie.
export const confirmed = new AsyncLocalStorage<{ id: string; tx?: Tx }>();
export const centerSession = {
  id: "center-session",
  endpoints: {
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
