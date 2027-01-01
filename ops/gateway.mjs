import { randomUUID, X509Certificate } from "node:crypto";
import { readFileSync } from "node:fs";
import { request } from "node:http";
import { createServer } from "node:https";
import { BlockList, isIP } from "node:net";
import { createSecureContext } from "node:tls";
import { performance } from "node:perf_hooks";

const read = (name) => readFileSync(`/run/secrets/${name}`, "utf8").trimEnd();
const pages = new Set([
  "/",
  "/auth-error",
  "/sign-in",
  "/sign-in/github",
  "/sign-in/link",
  "/sign-in/factor",
  "/sign-up",
  "/forgot-password",
  "/reset-password",
  "/recover",
  "/verify-email",
  "/challenge",
  "/consent",
  "/account",
  "/account/confirm-github",
  "/account/overview",
  "/account/activity",
  "/account/apps",
  "/account/security",
  "/account/sessions",
  "/account/consents",
  "/account/profile",
]);
const protocol = new Set([
  "GET /.well-known/oauth-authorization-server/api/auth",
  "GET /api/auth/.well-known/openid-configuration",
  "GET /api/auth/.well-known/oauth-authorization-server",
  "GET /api/auth/jwks",
  "GET /api/auth/oauth2/authorize",
  "GET /api/auth/oauth2/userinfo",
  "POST /api/auth/oauth2/token",
  "POST /api/auth/sign-out",
  "POST /api/v1/interaction",
]);
const reservedConnections = new Set([
  "passkey", "password", "credential", "email", "factor", "qq", "connections",
  "sign-in", "sign-up", "clear-preference", "complete-login", "change-password",
  "inspect-email", "change-email", "cancel-change", "confirm-change", "forgot-password",
  "reset-password", "verify-email",
]);

// Match the wire path, before URL or framework normalization. No fallback to
// the new issuer. Unknown paths must also stay unclaimed at the outer router.
export function classify(edge, method, url) {
  if (url.length > 8192 || url.includes("#")) return;
  const [path] = url.split("?", 1);
  if (!/^\/[\w./~-]*$/.test(path) || /\/\/|\/\.{1,2}(?:\/|$)/.test(path)) return;
  if (edge === "ops")
    return method === "GET" && /^\/internal\/health\/(live|ready|metrics)$/.test(url)
      ? "ops"
      : undefined;
  if (edge === "service")
    return method === "POST" &&
      /^\/internal\/v1\/access\/(check|exchange|release|notices)$/.test(url)
      ? "service"
      : undefined;
  if (edge !== "private" && edge !== "public") return;
  if (method === "GET" || method === "HEAD") {
    if (
      /^\/_next\/static\/[\w-]+\/_(buildManifest|clientMiddlewareManifest|ssgManifest)\.js$/.test(
        path,
      )
    )
      return "asset";
    if (/^\/_next\/static\/(chunks|media)\/[\w./~-]+\.(js|css|woff2|svg|png)$/.test(path))
      return "asset";
    if (/^\/(visuals\/([a-h](-wide)?\.svg|flower\.svg|github\.svg|google\.png)|icon\.svg|_next\/image)$/.test(path))
      return "image";
    if (pages.has(path)) return "page";
    if (edge === "private" && /^\/admin(?:\/[\w-]{1,128}){0,2}$/.test(path)) return "admin";
  }
  if (edge === "private" && /^(GET|POST|PUT|PATCH|DELETE)$/.test(method) &&
      /^\/api\/management\/v1\/(me|apps|groups|users|policies|settings|operations|audit-events)(?:\/[\w-]{1,128}){0,3}$/.test(path))
    return "management";
  if (method === "GET" && url === "/.well-known/webauthn") return "webauthn";
  if (protocol.has(`${method} ${path}`)) return "protocol";
  if ((method === "GET" || method === "POST") && path === "/api/v1/identity/connections")
    return "identity";
  const connection = /^\/api\/v1\/identity\/([a-z][a-z0-9-]{0,31})\/(callback|test|start)$/.exec(path);
  if (connection && !reservedConnections.has(connection[1])) {
    const callback = connection[2] === "callback" || connection[2] === "test";
    if (callback && method === "GET") return "protocol";
    if (!callback && method === "POST") return "identity";
  }
  if (
    method === "POST" &&
    /^\/api\/v1\/identity\/(sign-in|clear-preference|email\/(start|verify|create|cancel)|complete-login|change-password|inspect-email|change-email|cancel-change|confirm-change|forgot-password|reset-password|sign-up|verify-email|github\/(confirm|pending|signup|associate|cancel)|factor\/(cancel|confirm|recover|resume|start|codes|status|methods|options|register-options|register|register-cancel|remove|preference)|passkey\/(register-options|login-options|register|login|remove|cancel))$/.test(
      path,
    )
  )
    return "identity";
  if (
    /^(GET (apps|profile|sessions|consents|activity|logout-notices)|PATCH (profile|apps)|POST (profile|logout-all|logout-others)|DELETE sessions\/[\w-]{1,128}\/apps\/[\w-]{1,128}|DELETE (sessions|consents)\/[\w-]{1,128})$/.test(
      `${method} ${path.slice("/api/v1/me/".length)}`,
    ) &&
    path.startsWith("/api/v1/me/")
  )
    return "account";
  if (
    edge === "private" &&
    ((method === "POST" && path === "/api/v1/step-up/verify") ||
      ((method === "GET" || method === "PUT") && path === "/api/v1/admin/verification") ||
      ((method === "GET" || method === "PUT") && path === "/api/v1/admin/connections") ||
      (method === "POST" && path === "/api/v1/admin/connections/test") ||
      (/^(GET|POST|PUT|PATCH|DELETE)$/.test(method) &&
        /^\/api\/v1\/admin\/(audit|overview|policies|tokens|session|users|groups|clients|operations|deliveries)(?:\/[\w-]{1,128}){0,3}$/.test(
          path,
        )))
  )
    return "admin";
}

const forwarded = [
  "accept",
  "accept-language",
  "user-agent",
  "authorization",
  "origin",
  "content-type",
  "cookie",
  "sec-fetch-site",
  "sec-fetch-dest",
  "if-match",
  "idempotency-key",
  "rsc",
  "next-router-state-tree",
  "next-router-prefetch",
  "next-router-segment-prefetch",
];
export function upstream(edge, host, client, headers, proof, route) {
  const result = {
    host,
    "x-forwarded-proto": "https",
    "x-forwarded-host": host,
    "x-forwarded-for": client,
    "x-seer-client-ip": client,
  };
  const requested = "https://" + host;
  const privateFrame = requested === process.env.SEER_PRIVATE_FRAME_ORIGIN;
  const frame = route === "frame" || (route === "image" && requested === process.env.SEER_FRAME_ORIGIN);
  if (edge === "private" && (!frame || privateFrame)) result["x-seer-private-ingress"] = proof;
  const confirmation = headers["x-seer-confirm"];
  if (
    edge === "private" && route === "admin" && typeof confirmation === "string" &&
    /^recent\.[\w-]{43}$/.test(confirmation)
  ) result["x-seer-confirm"] = confirmation;
  if (edge === "service" || edge === "ops") result["x-seer-service-ingress"] = proof;
  const allow =
    route === "asset" || route === "image"
      ? ["accept"]
      : route === "management"
        ? ["authorization", "content-type", "idempotency-key", "if-match", "origin", "sec-fetch-site", "x-seer-client"]
      : route === "service"
        ? ["authorization", "content-type", "origin"]
        : route === "ops"
          ? []
          : forwarded;
  for (const name of allow) if (headers[name] !== undefined) result[name] = headers[name];
  return result;
}

function fail(res, status) {
  if (res.headersSent || res.destroyed) return res.destroy();
  res.setHeader("cache-control", "private, no-store");
  res.setHeader("content-type", "application/json");
  res.setHeader("connection", "close");
  if (status === 429) res.setHeader("retry-after", "1");
  res.writeHead(status);
  res.end(
    JSON.stringify({
      requestId: randomUUID(),
      retryable: status === 429 || status === 503,
      code: status === 429 ? "rate_limited" : status === 503 ? "unavailable" : "invalid_request",
    }),
  );
}

async function collect(stream, limit) {
  const parts = [];
  let bytes = 0;
  for await (const part of stream.iterator({ destroyOnReturn: false })) {
    bytes += part.length;
    if (bytes > limit) return;
    parts.push(part);
  }
  return Buffer.concat(parts);
}

// A release is live only when both images agree. Never echo a request header.
export function matchingRelease(web, gateway) {
  return typeof web === "string" && /^[a-f0-9]{24}$/.test(web) && web === gateway;
}

function proxy(req, res, headers, body, route, port) {
  const internal = route === "ops" || route === "service";
  const asset = route === "asset" || route === "image";
  const remote = request({
    host: "127.0.0.1",
    port,
    agent: false,
    method: req.method,
    path: req.url,
    headers: { ...headers, "content-length": body.length },
    signal: AbortSignal.timeout(internal ? 6500 : 15000),
  });
  res.once("close", () => remote.destroy());
  remote.once("error", () => fail(res, 503));
  remote.once("response", async (reply) => {
    try {
      const data = await collect(reply, internal ? 65536 : 8 * 1024 * 1024);
      if (
        !data ||
        (internal &&
          reply.statusCode !== 204 &&
          !/^application\/json\b/i.test(reply.headers["content-type"] ?? ""))
      ) {
        reply.destroy();
        return fail(res, 503);
      }
      for (const name of [
        "content-type",
        "content-encoding",
        "content-disposition",
        "content-security-policy",
        "cross-origin-resource-policy",
        "x-content-type-options",
        "referrer-policy",
        "vary",
        "retry-after",
        "www-authenticate",
        "location",
        "set-cookie",
        "x-seer-application-logout",
        "x-request-id",
      ]) {
        if ((asset || internal) && ["set-cookie", "location"].includes(name)) continue;
        if (reply.headers[name] !== undefined) res.setHeader(name, reply.headers[name]);
      }
      if (
        route === "page" && req.url === "/sign-in" && reply.statusCode === 200 &&
        matchingRelease(reply.headers["x-seer-release"], process.env.SEER_RELEASE_ID)
      ) {
        res.setHeader("x-seer-release", process.env.SEER_RELEASE_ID);
      }
      const cache =
        route === "asset" &&
        reply.statusCode === 200 &&
        !reply.headers["set-cookie"] &&
        reply.headers["cache-control"]?.includes("immutable");
      res.setHeader(
        "cache-control",
        cache ? "public, max-age=31536000, immutable" : "private, no-store",
      );
      res.writeHead(reply.statusCode);
      res.end(data);
    } catch {
      fail(res, 503);
    }
  });
  remote.end(body);
}

// Only a mutually authenticated proxy may supply the forwarding chain. Walk it
// from the TCP peer recorded by Traefik, stopping at the first untrusted hop.
export function proxyClient(ranges) {
  const trusted = new BlockList();
  if (!Array.isArray(ranges) || ranges.length > 2048) throw new Error();
  for (const range of ranges) {
    const [ip, prefix, ...extra] = range.split("/");
    const version = isIP(ip);
    const bits = prefix === undefined ? (version === 4 ? 32 : 128) : Number(prefix);
    if (extra.length || !version || !Number.isInteger(bits) || bits <= 0) throw new Error();
    trusted.addSubnet(ip, bits, version === 4 ? "ipv4" : "ipv6");
  }
  return (header) => {
    if (typeof header !== "string" || header.length > 2048) return;
    const hops = header.split(",");
    for (let i = hops.length - 1; i >= 0; i--) {
      const ip = hops[i].trim();
      const version = isIP(ip);
      if (!version || ip.includes("%")) return;
      if (i === 0 || !trusted.check(ip, version === 4 ? "ipv4" : "ipv6")) return ip;
    }
  };
}

// The outer proxy keeps the issuer SNI, and passes the exact frame Host.
// The alias serves the isolated document only, never console or account routes.
export function frameRoute(
  edge, issuer, host, method, url,
  configured = process.env.SEER_FRAME_ORIGIN,
  privateConfigured = process.env.SEER_PRIVATE_FRAME_ORIGIN,
  adminConfigured = process.env.SEER_ADMIN_ORIGIN,
) {
  if (!host || host === issuer || url.length > 8192 || url.includes("#") ||
    !((method === "GET" && (url.startsWith("/api/v1/frame?") || /^\/api\/v1\/frame\/assets\/[a-z-]{1,32}$/.test(url))) ||
    (method === "POST" && url === "/api/v1/frame"))) return false;
  const requested = "https://" + host;
  if (requested !== configured && requested !== privateConfigured) return false;
  const frame = URL.parse(requested);
  if (frame?.origin !== requested || frame.hostname.endsWith(".") || frame.hostname.includes("*") ||
      ["https://" + issuer, process.env.SEER_SERVICE_ORIGIN, adminConfigured].some(
        other => URL.parse(other ?? "")?.hostname === frame.hostname,
      )) return false;
  // A private hostname is never public, even if the configured ports differ.
  if (requested === privateConfigured) return edge === "private";
  return (edge === "public" || edge === "private") &&
    frame.hostname !== URL.parse(privateConfigured ?? "")?.hostname;
}

// A console alias serves only the management UI and its API on the private
// listener. The browser's Origin is preserved; the credential still belongs
// to the issuer RP. A client-supplied alias header never reaches the app.
export function adminAlias(
  edge, issuer, host, route, configured = process.env.SEER_ADMIN_ORIGIN,
  frame = process.env.SEER_FRAME_ORIGIN, privateFrame = process.env.SEER_PRIVATE_FRAME_ORIGIN,
) {
  if (edge !== "private" || !host || !["admin", "management", "asset", "image"].includes(route))
    return false;
  const url = URL.parse(configured ?? "");
  return url?.protocol === "https:" && url.origin === configured && url.host === host &&
    !url.hostname.endsWith(".") && !isIP(url.hostname.replace(/^\[|\]$/g, "")) &&
    !["https://" + issuer, frame, privateFrame, process.env.SEER_SERVICE_ORIGIN].some(
      other => URL.parse(other ?? "")?.hostname === url.hostname,
    );
}

// Only this listener's isolated frames and optional private console are
// related origins. Application callback URLs are never signing origins.
export function webauthnOrigins(
  edge, issuer, configured = process.env.SEER_FRAME_ORIGIN,
  privateConfigured = process.env.SEER_PRIVATE_FRAME_ORIGIN,
  adminConfigured = process.env.SEER_ADMIN_ORIGIN,
) {
  const origins = [...new Set([configured, privateConfigured])].filter(value => {
    const url = URL.parse(value ?? "");
    return url?.protocol === "https:" && url.origin === value &&
      frameRoute(edge, issuer, url.host, "POST", "/api/v1/frame", configured, privateConfigured, adminConfigured);
  });
  const admin = URL.parse(adminConfigured ?? "");
  if (admin && adminAlias(edge, issuer, admin.host, "admin", adminConfigured, configured, privateConfigured))
    origins.push(admin.origin);
  return origins;
}

// Socket publication and secret loading stay outside the request handler.
export function createGateway(edge, origin, proof, read, upstreamPort, forwardedClient) {
  if (!["public","private","service","ops"].includes(edge) ||
      !Number.isInteger(upstreamPort) || upstreamPort < 1 || upstreamPort > 65535 ||
      (edge !== "public" && !proof)) throw new Error();
  const internal = ["service", "ops"].includes(edge);
  const name = internal ? "service" : "public";
  const creds = { key: read(`${name}.key`), cert: read(`${name}.crt`) };
  const leaf = new X509Certificate(creds.cert);
  if (
    !leaf.checkHost(origin.hostname) ||
    leaf.validFromDate > new Date() ||
    leaf.validToDate <= new Date()
  )
    throw new Error();
  if (forwardedClient && (internal || typeof forwardedClient !== "function")) throw new Error();
  const mtls = edge !== "public" || Boolean(forwardedClient);
  const tls = {
    ...creds,
    minVersion: "TLSv1.2",
    requestCert: mtls,
    rejectUnauthorized: mtls,
    ca: mtls ? read(`${edge}.ca`) : undefined,
  };
  const context = createSecureContext(tls);
  const limits = new Map();
  const server = createServer(
    {
      ...tls,
      SNICallback(sni, cb) {
        if (sni !== origin.hostname) return cb(new Error());
        cb(null, context);
      },
      maxHeaderSize: 16384,
      headersTimeout: 5000,
      requestTimeout: 10000,
      connectionsCheckingInterval: 1000,
    },
    async (req, res) => {
      try {
        const frame = frameRoute(edge, origin.host, req.headers.host, req.method, req.url);
        const route = frame ? (req.url.startsWith("/api/v1/frame/assets/") ? "image" : "frame") : classify(edge, req.method, req.url);
        const alias = !frame && adminAlias(edge, origin.host, req.headers.host, route);
        if (
          req.socket.servername !== origin.hostname ||
          (!frame && !alias && req.headers.host !== origin.host) ||
          req.headersDistinct.host?.length !== 1
        )
          return fail(res, 421);
        if (
          Object.values(req.headersDistinct).some((values) => values.length !== 1) ||
          req.headers.upgrade ||
          req.headers["content-encoding"]
        )
          return fail(res, 400);
        if (!route) return fail(res, 404);
        if (internal) {
          // A full claim plus 25 acknowledgements must not starve live checks.
          const group = edge === "ops" ? "ops" :
            req.url.endsWith("/notices") ? "notices" :
            req.url.endsWith("/check") ? "check" : "login";
          const id = req.socket.getPeerCertificate().fingerprint256 + "/" + group;
          // A dashboard visit may fan out into dozens of independently checked
          // requests. Preserve sustained rates while accommodating bounded bursts.
          const now = performance.now();
          const rate = group === "ops" ? 8 : group === "notices" ? 32 : 20;
          const capacity = group === "check" ? 64 : rate;
          for (const [key, item] of limits) if (now >= item.fullAt) limits.delete(key);
          if (limits.size >= 1024 && !limits.has(id)) return fail(res, 429);
          const available = limits.get(id)?.fullAt ?? now;
          const next = Math.max(now, available) + 1000/rate;
          if (next - now > capacity*1000/rate) return fail(res, 429);
          limits.set(id, { fullAt: next });
        }
        // Only full token configurations can contain 256 long application IDs.
        const tokenConfig = route === "admin" && (
          (req.method === "POST" && req.url === "/api/v1/admin/tokens") ||
          (req.method === "PATCH" && /^\/api\/v1\/admin\/tokens\/[a-f0-9-]{36}$/.test(req.url))
        );
        const limit = internal ? 17000 :
          route === "management" ? 131072 :
          tokenConfig ? 64 * 1024 :
          route === "admin" && ["/api/v1/admin/policies", "/api/v1/admin/policies/tests"].includes(req.url) ? 131072 :
          route === "account" && req.url === "/api/v1/me/profile" ? 57344 : 32768;
        if (Number(req.headers["content-length"]) > limit) return fail(res, 413);
        const input = await collect(req, limit);
        if (!input) return fail(res, 413);
        if (input.length && ["GET", "HEAD"].includes(req.method)) return fail(res, 400);
        const client = forwardedClient
          ? req.socket.authorized && forwardedClient(req.headers["x-forwarded-for"])
          : req.socket.remoteAddress;
        if (!client) return fail(res, 400);
        if (route === "webauthn") {
          const origins = webauthnOrigins(edge, origin.host);
          res.writeHead(200, { "content-type": "application/json", "cache-control": "private, no-store" });
          return res.end(JSON.stringify({ origins }));
        }
        const headers = upstream(
          edge,
          frame ? req.headers.host : origin.host,
          client,
          req.headers,
          proof,
          route,
        );
        if (alias && route === "admin") headers["x-seer-admin-origin"] = "https://" + req.headers.host;
        proxy(req, res, headers, input, route, upstreamPort);
      } catch {
        fail(res, 503);
      }
    },
  );
  server.on("clientError", (_, socket) => socket.destroy());
  server.maxConnections = 256;
  return server;
}

function listener(edge, port, origin, proof, client, address = "0.0.0.0") {
  const server = createGateway(edge, origin, proof, read, 3000, client);
  server.on("error", () => process.exit(1));
  server.listen(port, address);
}

// Direct browser TLS belongs only to the isolated release lab. Dropping the
// proxy variable in a production deployment must never disable mutual TLS.
export function edgeSettings(env) {
  const bind = env.SEER_ACCESS_BIND;
  if (env.SEER_EDGE_PROXY === "lab-direct" &&
      env.BETTER_AUTH_URL === "https://authority.test:8443" &&
      env.SEER_SERVICE_ORIGIN === "https://access.authority.test:9443" &&
      bind === undefined) return { proxy: false, bind };
  if (env.SEER_EDGE_PROXY !== "traefik-mtls" || isIP(bind) !== 4 || bind === "0.0.0.0")
    throw new Error("Invalid edge mode or service bind");
  return { proxy: true, bind };
}

if (import.meta.main) {
  try {
    const pub = new URL(process.env.BETTER_AUTH_URL);
    const service = new URL(process.env.SEER_SERVICE_ORIGIN);
    const { proxy, bind } = edgeSettings(process.env);
    const getClient = proxy ? proxyClient(JSON.parse(read("trusted-proxies.json"))) : undefined;
    const edges = ["private", "service", "ops"];
    if (proxy) edges.push("public");
    const roots = edges.map((edge) => {
      const pem = read(`${edge}.ca`);
      const ca = new X509Certificate(pem);
      if (!ca.ca || pem.split("-----BEGIN CERTIFICATE-----").length !== 2) throw new Error();
      return ca.fingerprint256;
    });
    if (new Set(roots).size !== roots.length) throw new Error();
    const privateKey = read("SEER_PRIVATE_INGRESS_KEY");
    const serviceKey = read("SEER_SERVICE_INGRESS_KEY");
    if (
      pub.hostname === service.hostname ||
      pub.hostname.endsWith(".") ||
      service.hostname.endsWith(".") ||
      pub.protocol !== "https:" ||
      service.protocol !== "https:" ||
      pub.origin !== process.env.BETTER_AUTH_URL ||
      service.origin !== process.env.SEER_SERVICE_ORIGIN ||
      privateKey === serviceKey ||
      [privateKey, serviceKey].some((s) => !/^[\x21-\x7e]{32,256}$/.test(s))
    )
      throw new Error();
    listener("public", 8443, pub, undefined, getClient);
    listener("private", 8444, pub, privateKey, getClient);
    listener("service", 9443, service, serviceKey, undefined, bind);
    listener("ops", 9444, service, serviceKey, undefined, bind);
  } catch {
    console.error("TLS gateway configuration invalid");
    process.exit(1);
  }
}
