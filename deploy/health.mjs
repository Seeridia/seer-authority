import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import http from "node:http";
import https from "node:https";

// Use the real Host/SNI and a loopback socket, even when the issuer uses port 443.
export function probe(origin, port, path, options = {}) {
  const url = new URL(origin);
  const transport = options.proof ? http : https;
  return new Promise((resolve, reject) => {
    const request = transport.get({
      hostname: "127.0.0.1", port, path, agent: false,
      servername: url.hostname, minVersion: "TLSv1.2",
      ca: options.ca, cert: options.cert, key: options.key,
      allowPartialTrustChain: options.pinLeaf === true,
      signal: AbortSignal.timeout(7000),
      headers: {
        host: url.host, accept: "application/json",
        ...(options.proof && { "x-seer-service-ingress": options.proof }),
      },
    }, async (response) => {
      try {
        let text = "";
        response.setEncoding("utf8");
        for await (const chunk of response) {
          text += chunk;
          if (text.length > 65536) throw new Error();
        }
        if (response.statusCode !== 200 || !/^application\/json\b/i.test(response.headers["content-type"]))
          throw new Error();
        resolve(JSON.parse(text));
      } catch (error) {
        reject(error);
      }
    });
    request.on("error", reject);
  });
}

export async function discovery(origin, port, tls) {
  const issuer = origin + "/api/auth";
  const metadata = await probe(origin, port, "/api/auth/.well-known/openid-configuration", tls);
  if (metadata.issuer !== issuer || metadata.jwks_uri !== issuer + "/jwks" ||
      metadata.authorization_endpoint !== issuer + "/oauth2/authorize" ||
      metadata.token_endpoint !== issuer + "/oauth2/token") throw new Error();
}

export async function ready(origin, service, port, options) {
  const state = await probe(service, port, "/internal/health/ready", options);
  const fingerprint = createHash("sha256").update(origin + "/api/auth").digest("hex");
  if (state.status !== "ready" || state.issuerFingerprint !== fingerprint) throw new Error();
}

if (import.meta.main) {
  try {
    const { BETTER_AUTH_URL: origin, SEER_SERVICE_ORIGIN: service } = process.env;
    const read = name => readFileSync("/run/secrets/" + name, "utf8").trimEnd();
    if (process.argv[2] === "web") {
      await ready(origin, service, 3000, { proof: read("SEER_SERVICE_INGRESS_KEY") });
    } else if (process.argv[2] === "edge") {
      await discovery(origin, 8443, { ca: read("public.crt"), pinLeaf: true });
    } else throw new Error();
  } catch {
    console.error("Health check failed");
    process.exitCode = 1;
  }
}
