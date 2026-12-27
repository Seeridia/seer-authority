import { eq, sql } from "drizzle-orm";
import { published } from "../access/rules";
import { fault, record, referenceId } from "../admin/audit";
import { isPrivate } from "../admin/ingress";
import { optionalObject } from "../body";
import { personalToken } from "../db/management-schema";
import { allowAttempts, type Identity } from "../identity/common";
import { authorization, identify } from "./credentials";
import { read } from "./reads";
import { authorized, endpoint } from "./routes";
import { write } from "./writes";

function unauthorized(id: string) {
  const response = fault(401, "invalid_token", id);
  response.headers.set("www-authenticate", 'Bearer realm="SEER Authority", error="invalid_token"');
  return response;
}
export async function managementAPI(app: Identity, req: Request, path: string) {
  const requestId = referenceId();
  if (!isPrivate(app.settings, req.headers)) return fault(404, "not_found", requestId);
  if (req.headers.has("origin") || req.headers.has("sec-fetch-site"))
    return fault(403, "access_denied", requestId);
  const digest = authorization(req, app.settings.secret);
  if (!digest) return unauthorized(requestId);
  const route = endpoint(req.method, path);
  if (!route) return fault(404, "not_found", requestId);
  try {
    const parsed = await optionalObject(req, 131072);
    if (
      !parsed ||
      /seer_pat_[\w-]{20,}/i.test(path) ||
      /seer_pat_[\w-]{20,}/i.test(JSON.stringify(parsed)) ||
      /seer_pat_[\w-]{20,}/i.test(new URL(req.url).searchParams.toString())
    )
      return fault(400, "invalid_request", requestId);
    if (!(await allowAttempts(app, req, "management", digest, 60)))
      return fault(429, "rate_limited", requestId);
    return await app.db.transaction(async (tx) => {
      if (route.write) await tx.execute(sql`select pg_advisory_xact_lock(417740601)`);
      const found = await identify({ tx, app, req }, digest);
      if (!found) return unauthorized(requestId);
      const { token, name, code } = found;
      const userId = token.userId;
      const source = req.headers.get("x-seer-client") === "mcp" ? "MCP" : "API";
      const access = { app, tx, req, requestId, token, name, userId, source };
      const log = async (reason: string, success = false) => {
        await record(
          tx,
          {
            actor: userId,
            source,
            tokenId: token.id,
            action: "api." + route.id.replace(/[A-Z]/g, (c) => "-" + c.toLowerCase()),
            decision: success ? "allowed" : "denied",
            reason,
            target: path.split("/")[1] ?? token.id,
          },
          requestId,
        );
      };
      if (code) {
        await log(code);
        return code === "invalid_token" ? unauthorized(requestId) : fault(403, code, requestId);
      }
      if (!authorized(route, path, token.scopes, token.apps)) {
        await log("insufficient_scope");
        return fault(403, "insufficient_scope", requestId);
      }
      // Do not continue when the active policy book is unavailable or corrupted.
      await published(tx);
      await tx
        .update(personalToken)
        .set({ lastUsedAt: new Date() })
        .where(eq(personalToken.id, token.id));
      const response = route.write
        ? await write(access, route, path, parsed.body)
        : await read(access, route, path, parsed.body);
      if (!response.ok) {
        const data = await response.clone().json();
        await log(typeof data.code === "string" ? data.code : "invalid_request");
      } else if (!route.write || new URL(req.url).searchParams.has("preview"))
        await log(route.write ? "preview" : "read", true);
      return response;
    });
  } catch {
    return fault(503, "unavailable", requestId);
  }
}
