import { optionalObject } from "../body";
import { allowAttempts, type Identity } from "../identity/common";
import { accessChange, accessRead, closeClientSessions } from "./access";
import { fault, referenceId, result } from "./audit";
import { clientChange } from "./clients";
import { command, prove, VerificationExpired } from "./commands";
import { directoryChange } from "./directory";
import { browserOrigin, isPrivate } from "./ingress";
import { beginLogin, finishLogin } from "./login";
import { adminRead } from "./read";
import { withAdmin } from "./session";

export async function management(app: Identity, req: Request, path: string) {
  const id = referenceId();
  if (!isPrivate(app.settings, req.headers)) return fault(404, "not_found", id);
  if (!browserOrigin(app.settings, req)) return fault(403, "access_denied", id);
  if (req.method !== "GET" && new URL(req.url).search) return fault(400, "invalid_query", id);
  try {
    const parsed = await optionalObject(
      req,
      path === "policies" || path === "policies/tests" ? 131072 : 8192,
    );
    if (!parsed) return fault(400, "invalid_request", id);
    const { body } = parsed;
    if (req.method === "POST" && path === "session/login")
      return await beginLogin(app, req, body, id);
    if (req.method === "POST" && path === "session/verify")
      return await finishLogin(app, req, body, id);
    if (req.method === "POST" && path === "session") {
      const actor = await app.auth.api.getSession({ headers: req.headers });
      if (!actor) return fault(401, "login_required", id);
      if (!(await allowAttempts(app, req, "admin", actor.user.id, 12)))
        return fault(429, "rate_limited", id);
    }
    return await app.db.transaction((tx) =>
      withAdmin(tx, app, req, id, body, async (ctx) => {
        const sessions = path.match(/^clients\/([\w-]{1,128})\/sessions\/([\w-]{1,128})$/);
        if (sessions?.[1] && sessions[2] && req.method === "DELETE" && !body) {
          const [, client, person] = sessions;
          return command(ctx, body, () => closeClientSessions(ctx, client ?? "", person ?? ""));
        }
        if (path === "policies" || path === "policies/tests") {
          if (req.method === "GET" && path === "policies") return accessRead(ctx);
          if (req.method !== "PUT") return fault(405, "invalid_request", id);
          return command(ctx, body, () => accessChange(ctx, body, path === "policies/tests"));
        }
        if (req.method === "GET") return adminRead(ctx, path);
        if (req.method === "POST" && (path === "users/search" || path === "audit/search"))
          return body
            ? adminRead(ctx, path === "users/search" ? "users" : "audit", body)
            : fault(400, "invalid_query", id);
        if (path === "step-up/verify" && req.method === "POST") {
          if (!(await allowAttempts({ ...app, db: tx }, req, "admin", ctx.userId, 12)))
            return fault(429, "rate_limited", id);
          return prove(ctx, body);
        }
        if (path === "session/activity" && req.method === "POST" && !body) return result(204, {});
        return command(ctx, body, () =>
          path === "clients" || path.startsWith("clients/")
            ? clientChange(ctx, path, body)
            : directoryChange(ctx, path, body),
        );
      }),
    );
  } catch (error) {
    // Let the transaction roll back before responding with a retryable expiry.
    if (error instanceof VerificationExpired)
      return fault(403, error.sessionEnded ? "admin_session_required" : "challenge_expired", id);
    return fault(503, "unavailable", id);
  }
}
