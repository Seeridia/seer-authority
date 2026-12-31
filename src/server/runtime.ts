import { randomUUID } from "node:crypto";
import { after } from "next/server";
import { Pool } from "pg";
import { fault } from "./admin/audit";
import { catalog } from "./admin/catalog";
import { createAuthority } from "./authority";
import { mailerFromEnv } from "./identity/mail";
import { providerSettings } from "./identity/providers/config";

function initialize() {
  const origin = process.env.BETTER_AUTH_URL;
  const secret = process.env.BETTER_AUTH_SECRET;
  const url = process.env.DATABASE_URL;
  if (!origin || !secret || !url) throw new Error("Identity service is not configured");
  const portal = process.env.SEER_DEFAULT_PORTAL || "overview";
  if (portal !== "overview" && portal !== "security" && portal !== "apps")
    throw new Error("Unknown portal");
  const settings = {
    portal: portal as "overview" | "security" | "apps",
    origin,
    secret,
    adminOrigin: process.env.SEER_ADMIN_ORIGIN || undefined,
    frameOrigin: process.env.SEER_FRAME_ORIGIN || undefined,
    privateFrameOrigin: process.env.SEER_PRIVATE_FRAME_ORIGIN || undefined,
    privateIngressKey: process.env.SEER_PRIVATE_INGRESS_KEY || undefined,
    serviceIngressKey: process.env.SEER_SERVICE_INGRESS_KEY || undefined,
    catalog: catalog(process.env.SEER_ALLOWED_CALLBACKS),
    serviceOrigin: process.env.SEER_SERVICE_ORIGIN || undefined,
    mailer: mailerFromEnv(process.env, origin),
    ...providerSettings(process.env, origin),
    allowPermanentTokens: process.env.SEER_ALLOW_PERMANENT_TOKENS === "true",
    trustClientIp: process.env.SEER_TRUST_CLIENT_IP === "true",
  };
  if (
    settings.serviceOrigin &&
    (!settings.serviceIngressKey ||
      settings.serviceIngressKey.length < 32 ||
      settings.serviceIngressKey === settings.privateIngressKey ||
      settings.serviceIngressKey === secret)
  )
    throw new Error("Missing independent service ingress proof");
  if (
    settings.privateIngressKey &&
    (settings.privateIngressKey.length < 32 || settings.privateIngressKey === secret)
  )
    throw new Error("Invalid private ingress proof");
  const pool = new Pool({
    connectionString: url,
    max: 12,
    connectionTimeoutMillis: 3000,
    statement_timeout: 5000,
  });
  pool.on("error", () => console.error("Identity database connection interrupted"));
  return { settings, server: createAuthority(pool, settings) };
}

// Lazy so that builds never open a connection. Share the same small pool
// across App Router entries, including local hot reloads.
const runtime = globalThis as typeof globalThis & { seerRuntime?: ReturnType<typeof initialize> };
export function getRuntime() {
  runtime.seerRuntime ??= initialize();
  return runtime.seerRuntime;
}

export async function handle(request: Request) {
  try {
    const { server } = getRuntime();
    if (!request.headers.has("host")) return new Response(null, { status: 400 });
    const response = await server.handle(request);
    const path = new URL(request.url).pathname;
    if (
      (response.ok &&
        request.method === "POST" &&
        (path.startsWith("/api/v1/identity/") ||
          path === "/api/v1/interaction" ||
          path === "/api/v1/me/profile")) ||
      (response.status === 303 &&
        response.headers.get("location")?.startsWith("/sign-in/github?result=verify")) ||
      (response.status === 303 &&
        ["/account/overview", "/account/security", "/account/apps"].includes(
          response.headers.get("location") ?? "",
        ))
    ) {
      after(async () => {
        try {
          await server.deliverMail();
        } catch {
          console.error("Mail jobs unavailable");
        }
      });
    }
    if (
      response.status < 500 ||
      (response.status === 503 && (path.startsWith("/internal/") || path.startsWith("/api/v1/")))
    )
      return response;
  } catch {
    // Never forward database, token or request details to a browser or log.
  }
  const path = new URL(request.url).pathname;
  if (path.startsWith("/api/v1/") || path.startsWith("/api/management/v1/"))
    return fault(503, "unavailable");
  return Response.json(
    path.startsWith("/api/auth/")
      ? { error: "server_error" }
      : { code: "unavailable", requestId: randomUUID() },
    {
      status: 503,
      headers: { "Cache-Control": "private, no-store" },
    },
  );
}
