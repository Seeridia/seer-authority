import { execFileSync, spawn } from "node:child_process";
import { createHash, randomBytes, X509Certificate } from "node:crypto";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { type IncomingMessage, type ServerResponse, request as upstream } from "node:http";
import { createServer, request as secureRequest } from "node:https";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { TLSSocket } from "node:tls";
import type { CustomFetch } from "openid-client";
import { loopbackPort } from "./postgres";

export type Handler = (req: IncomingMessage, res: ServerResponse, url: URL) => Promise<void>;
const browserSites = ["authority.test", "reader.test", "manager.test", "console.test"];
const sites = [...browserSites, "service.test"];

async function certificate(dir: string) {
  const cert = join(dir, "local.pem");
  const key = join(dir, "local.key");
  execFileSync(
    "openssl",
    [
      "req",
      "-x509",
      "-newkey",
      "rsa:2048",
      "-sha256",
      "-nodes",
      "-days",
      "1",
      "-subj",
      "/CN=authority.test",
      "-addext",
      `subjectAltName=${sites.map((name) => `DNS:${name}`).join(",")}`,
      "-keyout",
      key,
      "-out",
      cert,
    ],
    { stdio: "ignore" },
  );
  const pem = await readFile(cert);
  const spki = new X509Certificate(pem).publicKey.export({ type: "spki", format: "der" });
  return {
    path: cert,
    keyPath: key,
    cert: pem,
    key: await readFile(key),
    pin: createHash("sha256").update(spki).digest("base64"),
  };
}

function gateway(port: number): Handler {
  return async (req, res, url) => {
    const headers: IncomingMessage["headers"] = {
      ...req.headers,
      host: url.host,
      "x-forwarded-proto": "https",
      "x-forwarded-host": url.host,
    };
    delete headers["x-forwarded-for"];
    delete headers.forwarded;
    const request = upstream(
      { hostname: "127.0.0.1", port, path: url.pathname + url.search, method: req.method, headers },
      (response) => {
        res.writeHead(response.statusCode ?? 502, response.headers);
        response.pipe(res);
      },
    );
    request.on("error", () => {
      res.statusCode = 502;
      res.end();
    });
    req.pipe(request);
  };
}

export async function laboratory() {
  const dir = await mkdtemp(join(tmpdir(), "seer-tls-"));
  const tls = await certificate(dir).catch(async () => {
    await rm(dir, { recursive: true, force: true });
    throw new Error("OpenSSL with -addext is required");
  });
  const nextPort = await loopbackPort();
  const proxy = gateway(nextPort);
  const handlers = new Map<string, Handler>();
  let privateProof: string | undefined;
  const listeners: ReturnType<typeof createServer>[] = [];
  let child: ReturnType<typeof spawn> | undefined;
  async function close() {
    for (const server of listeners) {
      server.closeAllConnections();
      await new Promise<void>((done) => server.close(() => done()));
    }
    await stop();
    await rm(dir, { recursive: true, force: true });
  }
  async function stop() {
    if (child?.exitCode === null && !child.signalCode) {
      const exited = new Promise<void>((done) => child?.once("exit", () => done()));
      child.kill("SIGTERM");
      const timeout = setTimeout(() => child?.kill("SIGKILL"), 3500);
      await exited;
      clearTimeout(timeout);
    }
    child = undefined;
  }

  async function listen(hosts: string[]) {
    const server = createServer({ cert: tls.cert, key: tls.key }, (req, res) => {
      res.setHeader("Cache-Control", "private, no-store");
      res.setHeader("Referrer-Policy", "no-referrer");
      const sni = (req.socket as TLSSocket).servername;
      const base = `https://${req.headers.host}`;
      if (!sni || !hosts.includes(sni) || req.headers.host !== `${sni}:${req.socket.localPort}`) {
        res.statusCode = 421;
        res.end();
        return;
      }
      const url = new URL(req.url ?? "/", base);
      const handler = handlers.get(url.origin);
      if (
        !handler ||
        url.origin !== base ||
        (sni === "authority.test" && url.pathname.startsWith("/internal")) ||
        (sni === "service.test" &&
          !url.pathname.startsWith("/internal/v1/access/") &&
          !url.pathname.startsWith("/internal/health/"))
      ) {
        res.statusCode = 404;
        res.end();
        return;
      }
      // Only the matched private console handler may supply this trusted header.
      delete req.headers["x-seer-admin-origin"];
      handler(req, res, url).catch(() => {
        if (!res.headersSent) res.statusCode = 500;
        res.end();
      });
    });
    listeners.push(server);
    await new Promise<void>((done, reject) =>
      server.once("error", reject).listen(0, "127.0.0.1", () => done()),
    );
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No loopback port");
    return address.port;
  }

  try {
    const port = await listen(browserSites);
    const internalPort = await listen(["service.test"]);
    const origin = `https://authority.test:${port}`;
    const serviceOrigin = `https://service.test:${internalPort}`;
    const reader = `https://reader.test:${port}`;
    const manager = `https://manager.test:${port}`;
    const adminOrigin = `https://console.test:${port}`;
    handlers.set(origin, (request, response, url) => {
      delete request.headers["x-seer-private-ingress"];
      delete request.headers["x-seer-service-ingress"];
      if (privateProof) request.headers["x-seer-private-ingress"] = privateProof;
      return proxy(request, response, url);
    });
    const serviceProof = randomBytes(32).toString("hex");
    handlers.set(serviceOrigin, (request, response, url) => {
      delete request.headers["x-seer-private-ingress"];
      request.headers["x-seer-service-ingress"] = serviceProof;
      return proxy(request, response, url);
    });
    const issuer = `${origin}/api/auth`;

    const transport: CustomFetch = async (target, init) => {
      const url = new URL(target);
      if (url.origin !== origin && url.origin !== serviceOrigin)
        throw new Error("Unexpected lab destination");
      const req = new Request(url, {
        ...init,
        body: init.body instanceof Uint8Array ? new Uint8Array(init.body) : init.body,
      });
      const body = req.body ? Buffer.from(await req.arrayBuffer()) : undefined;
      return new Promise<Response>((done, reject) => {
        const query = secureRequest(
          {
            hostname: "127.0.0.1",
            servername: url.hostname,
            port: url.port,
            path: url.pathname + url.search,
            ca: tls.cert,
            method: req.method,
            headers: { ...Object.fromEntries(req.headers), host: url.host },
            signal: req.signal,
            timeout: 5000,
          },
          (response) => {
            const chunks: Buffer[] = [];
            response.on("data", (chunk) => chunks.push(chunk));
            response.on("error", reject);
            response.on("end", () => {
              const headers = new Headers();
              for (const [name, values] of Object.entries(response.headersDistinct)) {
                for (const value of values ?? []) headers.append(name, value);
              }
              const status = response.statusCode ?? 502;
              const content = [204, 205, 304].includes(status)
                ? null
                : new Uint8Array(Buffer.concat(chunks));
              done(new Response(content, { status, headers }));
            });
          },
        );
        query.on("timeout", () => query.destroy(new Error("Lab timeout")));
        query.on("error", reject);
        query.end(body);
      });
    };

    async function start(databaseUrl: string, secret: string, smtp?: Record<string, string>) {
      child = spawn(
        process.execPath,
        ["--import", resolve("tests/support/local-resolver.mjs"), ".next/standalone/server.js"],
        {
          env: {
            PATH: process.env.PATH,
            HOME: dir,
            TMPDIR: dir,
            NODE_ENV: "production",
            NEXT_TELEMETRY_DISABLED: "1",
            HOSTNAME: "127.0.0.1",
            PORT: String(nextPort),
            NODE_EXTRA_CA_CERTS: tls.path,
            DATABASE_URL: databaseUrl,
            BETTER_AUTH_URL: origin,
            BETTER_AUTH_SECRET: secret,
            SEER_SERVICE_ORIGIN: serviceOrigin,
            SEER_SERVICE_INGRESS_KEY: serviceProof,
            ...smtp,
          },
          stdio: "ignore",
        },
      );
      for (let attempt = 0; attempt < 80 && child.exitCode === null; attempt++) {
        const response = await transport(`${issuer}/.well-known/openid-configuration`, {
          method: "GET",
          headers: {},
          redirect: "manual",
          body: undefined,
          signal: AbortSignal.timeout(3000),
        }).catch(() => null);
        if (response?.ok) return;
        if (response && response.status !== 502)
          throw new Error(`Discovery status ${response.status}`);
        await delay(125);
      }
      throw new Error("Next.js standalone failed to start");
    }

    function request(
      url: string,
      method: "GET" | "POST" = "GET",
      headers: Record<string, string> = {},
      body?: string,
    ) {
      return transport(url, {
        method,
        headers,
        body,
        redirect: "manual",
        signal: AbortSignal.timeout(5000),
      });
    }
    const args = [
      "--no-proxy-server",
      "--disable-background-networking",
      `--host-resolver-rules=${sites.map((host) => `MAP ${host} 127.0.0.1`).join(",")},MAP * ~NOTFOUND`,
      `--ignore-certificate-errors-spki-list=${tls.pin}`,
    ];
    return {
      origin,
      serviceOrigin,
      reader,
      manager,
      adminOrigin,
      issuer,
      handlers,
      privateIngress: (value?: string) => {
        privateProof = value;
      },
      start,
      stop,
      trustRoot: tls.path,
      testTlsKey: tls.keyPath,
      transport,
      request,
      args,
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
export type Lab = Awaited<ReturnType<typeof laboratory>>;
