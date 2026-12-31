import { createLocalJWKSet, jwtVerify } from "jose";
import type { Pool } from "pg";
import type { Catalog } from "../admin/catalog";
import type { configureIdentity } from "../authority";
import { readback } from "./readback";

type Auth = ReturnType<typeof configureIdentity>;
type Counter = {
  requests: number;
  rejected: number;
  errors: number;
  milliseconds: number;
  overOneSecond: number;
};
const audience = "urn:seer:internal:readiness";

export async function signingProbe(auth: Auth, issuer: string) {
  const iat = Math.floor(Date.now() / 1000);
  // No subject, session, scope or client audience. The token never leaves the process.
  const { token } = await auth.api.signJWT({
    body: { payload: { aud: audience, iat, exp: iat + 15 } },
  });
  const keys = await auth.api.getJwks();
  const { protectedHeader } = await jwtVerify(token, createLocalJWKSet(keys), {
    issuer,
    audience,
    algorithms: ["RS256"],
    maxTokenAge: 15,
  });
  if (!protectedHeader.kid) throw new Error("Missing signing key");
  return protectedHeader.kid;
}

function category(path: string) {
  if (path.startsWith("/internal/health/")) return;
  if (path === "/internal/v1/access/check") return "check";
  if (path === "/internal/v1/access/notices") return "notices";
  if (path.startsWith("/internal/v1/access/")) return "admission";
  if (path === "/api/auth/oauth2/token") return "token";
  if (/^\/api\/v1\/identity\/[a-z][a-z0-9-]{0,31}\/callback$/.test(path)) return "callback";
  if (path === "/api/v1/identity/sign-in" || path === "/api/v1/identity/complete-login")
    return "login";
  if (path.startsWith("/api/v1/identity/")) return "identity";
  if (path.startsWith("/api/v1/admin/") || path === "/api/v1/step-up/verify") return "admin";
  if (path.startsWith("/api/v1/me/")) return "account";
  if (path.includes("/authorize") || path.includes("/interact")) return "authorize";
  return "provider";
}

export async function queueMetrics(pool: Pool) {
  const {
    rows: [row],
  } = await pool.query(`
  SELECT
   (SELECT count(*)::int FROM revocation_outbox WHERE state='failed') as "deliveryFailed",
   (SELECT count(*)::int FROM revocation_outbox WHERE state IN ('ready','leased')) as "deliveryPending",
   (SELECT coalesce(extract(epoch FROM now()-min(created_at))::int,0) FROM revocation_outbox WHERE state IN ('ready','leased')) as "deliveryAgeSeconds",
   (SELECT count(*)::int FROM admin_operation WHERE state='unknown') as "credentialsUnknown",
   (SELECT count(*)::int FROM admin_operation WHERE state='pending' AND expires_at<=now()) as "credentialsExpired",
   (SELECT count(*)::int FROM mail_job WHERE status='unknown' AND created_at>=now()-interval '1 day') as "mailUnknownDay",
   (SELECT count(*)::int FROM mail_job WHERE status IN ('queued','sending')) as "mailPending",
   (SELECT coalesce(extract(epoch FROM now()-min(created_at))::int,0) FROM mail_job WHERE status IN ('queued','sending')) as "mailAgeSeconds"
 `);
  return row as {
    deliveryFailed: number;
    deliveryPending: number;
    deliveryAgeSeconds: number;
    credentialsUnknown: number;
    credentialsExpired: number;
    mailUnknownDay: number;
    mailPending: number;
    mailAgeSeconds: number;
  };
}
export function monitor(
  pool: Pool,
  auth: Auth,
  issuer: string,
  portal: "overview" | "security" | "apps" = "overview",
  apps?: Catalog,
) {
  const startedAt = new Date().toISOString();
  let peakWaiting = 0;
  const totals: Record<string, Counter> = {};
  async function observe(request: Request, run: () => Promise<Response>) {
    const name = category(new URL(request.url).pathname);
    if (!name) return run();
    const start = performance.now();
    let status = 503;
    try {
      const response = await run();
      status = response.status;
      return response;
    } finally {
      totals[name] ??= {
        requests: 0,
        rejected: 0,
        errors: 0,
        milliseconds: 0,
        overOneSecond: 0,
      };
      const item = totals[name];
      peakWaiting = Math.max(peakWaiting, pool.waitingCount);
      item.requests++;
      if (status >= 500) item.errors++;
      else if (status >= 400) item.rejected++;
      const ms = performance.now() - start;
      item.milliseconds += Math.round(ms);
      if (ms > 1000) item.overOneSecond++;
    }
  }
  async function probe(req: Request) {
    const { pathname, search } = new URL(req.url);
    const reply = (data: object, status = 200) =>
      Response.json(data, { status, headers: { "cache-control": "private, no-store" } });
    if (req.method !== "GET" || search) return new Response(null, { status: 404 });
    try {
      if (pathname === "/internal/health/live") return reply({ status: "live" });
      if (pathname === "/internal/health/ready") {
        await pool.query(
          "select a.id, r.due, r.operation_id, p.revision, e.resource from admin_operation a, revocation_outbox r, client_policy p, audit_event e limit 0",
        );
        await signingProbe(auth, issuer);
        return reply(await readback(pool, issuer, portal, apps));
      }
      if (pathname === "/internal/health/metrics") {
        const queues = await queueMetrics(pool);
        return reply({
          startedAt,
          requests: totals,
          process: { rssBytes: process.memoryUsage.rss(), cpu: process.cpuUsage(), peakWaiting },
          queues,
          pool: { connected: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount },
        });
      }
    } catch {
      return reply({ status: "unavailable" }, 503);
    }
    return new Response(null, { status: 404 });
  }
  return { observe, probe };
}
