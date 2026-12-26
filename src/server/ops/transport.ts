import { readFileSync } from "node:fs";
import { type RequestOptions, request } from "node:https";
import { isAbsolute } from "node:path";
import { z } from "zod";

const origin = z
  .string()
  .url()
  .refine((s) => s.startsWith("https://") && new URL(s).origin === s);
const port = z
  .string()
  .regex(/^[1-9]\d{0,4}$/)
  .transform(Number)
  .pipe(z.int().max(65535));
const material = (path: string | undefined) => {
  if (!path || !isAbsolute(path)) throw new Error("Missing operator TLS file");
  return readFileSync(path);
};

// Overrides change only the TCP destination port. Preserve the canonical Host, SNI and
// certificate check. No redirect, ambient proxy, cookie jar, connection pool or retry.
function probe(
  base: URL,
  path: string,
  options: Pick<RequestOptions, "port" | "ca" | "cert" | "key">,
) {
  return new Promise<Response>((resolve, reject) => {
    const req = request(
      {
        ...options,
        hostname: base.hostname,
        servername: base.hostname,
        method: "GET",
        path,
        agent: false,
        minVersion: "TLSv1.2",
        rejectUnauthorized: true,
        headers: { host: base.host, accept: "application/json", "cache-control": "no-store" },
        signal: AbortSignal.timeout(7000),
      },
      async (response) => {
        try {
          const chunks: Buffer[] = [];
          let size = 0;
          for await (const chunk of response) {
            size += chunk.length;
            if (size > 65536) throw new Error("Oversized read-back");
            chunks.push(chunk);
          }
          const status = response.statusCode;
          if (
            !status ||
            !response.complete ||
            (status === 200 &&
              response.headers["content-type"]?.split(";")[0] !== "application/json")
          )
            throw new Error("Invalid read-back");
          resolve(new Response(Buffer.concat(chunks), { status }));
        } catch (error) {
          reject(error);
        }
      },
    );
    req.on("error", reject);
    req.end();
  });
}

export function operatorTransport(env: NodeJS.ProcessEnv) {
  const service = new URL(origin.parse(env.SEER_SERVICE_ORIGIN));
  const site = new URL(origin.parse(env.BETTER_AUTH_URL));
  if (site.hostname === service.hostname) throw new Error("Dedicated service host required");
  const tls = {
    ca: material(env.SEER_OPS_CA_FILE),
    cert: material(env.SEER_OPS_CLIENT_CERT_FILE),
    key: material(env.SEER_OPS_CLIENT_KEY_FILE),
    port: port.parse(env.SEER_OPS_PORT || "9444"),
  };
  return {
    issuer: `${site.origin}/api/auth`,
    health: (name: "metrics" | "ready") => probe(service, `/internal/health/${name}`, tls),
    publicProbe: (path: "/internal/health/ready" | "/api/auth/.well-known/openid-configuration") =>
      probe(site, path, { port: port.parse(env.SEER_PUBLIC_PROBE_PORT || site.port || "443") }),
  };
}
