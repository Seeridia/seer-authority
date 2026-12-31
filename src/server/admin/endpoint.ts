import { optionalObject } from "../body";
import type { Identity } from "../identity/common";
import { adminVerification } from "../identity/verification";
import {
  planVerificationSettings,
  readVerificationSettings,
  settingsInput,
} from "../identity/verification-settings";
import { tokenConsole } from "../management/tokens";
import { accessChange, accessRead, closeClientSessions } from "./access";
import { fault, referenceId, result } from "./audit";
import { clientChange } from "./clients";
import { command, prove, VerificationExpired } from "./commands";
import { manageConnections, PolicyError } from "./connections";
import { directoryChange } from "./directory";
import { browserOrigin, isPrivate } from "./ingress";
import { beginLogin, finishLogin } from "./login";
import { adminRead } from "./read";
import { allowAdminVerification, sessionBody, stepBody, withAdmin } from "./session";

export async function management(app: Identity, req: Request, path: string) {
  const id = referenceId();
  if (!isPrivate(app.settings, req.headers)) return fault(404, "not_found", id);
  const alias = req.headers.get("x-seer-admin-origin");
  if (alias !== null && (!app.settings.adminOrigin || alias !== app.settings.adminOrigin))
    return fault(403, "access_denied", id);
  const origin = alias ?? app.settings.origin;
  if (!browserOrigin({ origin }, req)) return fault(403, "access_denied", id);
  return adminVerification.run(origin, () => dispatch(app, req, path, id));
}

function adminBodyLimit(method: string, path: string) {
  if (path === "policies" || path === "policies/tests") return 128 * 1024;
  // 256 application IDs of up to 128 bytes, plus scopes, networks and JSON framing.
  if (
    (method === "POST" && path === "tokens") ||
    (method === "PATCH" && /^tokens\/[a-f0-9-]{36}$/.test(path))
  )
    return 64 * 1024;
  // Options and proofs carry only a ticket or challenge and the factor fields.
  // The original command is resubmitted under its own limit after verification.
  if (
    method === "POST" &&
    (path === "step-up/verify" || path === "session" || path === "session/verify")
  )
    return 16 * 1024;
  return 8192;
}

async function dispatch(app: Identity, req: Request, path: string, id: string) {
  if (req.method !== "GET" && new URL(req.url).search) return fault(400, "invalid_query", id);
  try {
    const parsed = await optionalObject(req, adminBodyLimit(req.method, path));
    if (!parsed) return fault(400, "invalid_request", id);
    const { body } = parsed;
    if (req.method === "POST" && path === "session/login")
      return await beginLogin(app, req, body, id);
    if (req.method === "POST" && path === "session/verify")
      return await finishLogin(app, req, body, id);
    if (req.method === "POST" && path === "session") {
      const actor = await app.auth.api.getSession({ headers: req.headers });
      if (!actor) return fault(401, "login_required", id);
      const action = sessionBody.safeParse(body).data?.action;
      if (!(await allowAdminVerification(app, req, actor.user.id, action)))
        return fault(429, "rate_limited", id);
    }
    return await app.db.transaction((tx) =>
      withAdmin(tx, app, req, id, body, async (ctx) => {
        if (path === "connections" || path === "connections/test")
          return manageConnections(ctx, path, body);
        if (path === "tokens" || path.startsWith("tokens/")) return tokenConsole(ctx, path, body);
        if (path === "verification") {
          if (new URL(req.url).search) return fault(400, "invalid_query", id);
          if (req.method === "GET" && body === undefined)
            return result(200, await readVerificationSettings(tx));
          if (req.method !== "PUT") return fault(405, "invalid_request", id);
          const input = settingsInput.safeParse(body);
          if (!input.success) return fault(400, "invalid_request", id);
          return command(ctx, body, () => planVerificationSettings(tx, input.data.platformDefault));
        }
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
          const action = stepBody.safeParse(body).data?.action;
          if (!(await allowAdminVerification({ ...app, db: tx }, req, ctx.userId, action)))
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
    if (error instanceof PolicyError)
      return fault(error.message === "version_conflict" ? 412 : 409, error.message, id);
    if (error instanceof VerificationExpired)
      return fault(403, error.sessionEnded ? "admin_session_required" : "challenge_expired", id);
    return fault(503, "unavailable", id);
  }
}
