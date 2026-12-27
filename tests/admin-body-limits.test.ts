import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { request } from "node:https";
import type { Server } from "node:net";
import { type TestContext, test } from "node:test";
import { appScopes } from "@/lib/management";
import { createAuthority } from "@/server/authority";
import { oauthClient } from "@/server/db/auth-schema";
import { authorityAdmin, clientPolicy } from "@/server/db/schema";
import { privateHeaders } from "@/server/identity/private-session";
import { createGateway } from "../ops/gateway.mjs";
import { registerUser, sessionCookie } from "./support/fixtures";
import { laboratory } from "./support/https";
import { memberLab, memberOrigin as origin, password } from "./support/member";
import { hardwareKey } from "./support/security-key";

const admin = "/api/v1/admin/";
const verify = "/api/v1/step-up/verify";
const apps = Array.from({ length: 256 }, (_, i) => String(i).padStart(128, "a"));
const clientOrigin = `https://${`${"a".repeat(58)}.`.repeat(4)}test`;
const config = {
  name: "密".repeat(64),
  mode: "confirm",
  networks: Array.from(
    { length: 20 },
    (_, i) => `2001:0db8:0000:0000:0000:0000:0000:${String(i).padStart(4, "0")}/128`,
  ),
  apps,
  scopes: appScopes,
};
const create = JSON.stringify({ config, expiresAt: new Date(Date.now() + 86400000).toISOString() });
const edit = JSON.stringify({ ...config, mode: "automatic" });
const pad = (text: string, bytes: number) => text + " ".repeat(bytes - Buffer.byteLength(text));

async function listen(t: TestContext, server: Server) {
  await new Promise<void>((resolve, reject) =>
    server.once("error", reject).listen(0, "127.0.0.1", resolve),
  );
  t.after(() => new Promise<void>((resolve) => server.close(() => resolve())));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  return address.port;
}

test("admin gateway · only token creation and editing need a larger token request", async (t) => {
  const lab = await laboratory();
  t.after(() => lab.close());
  const cert = await readFile(lab.trustRoot);
  const key = await readFile(lab.testTlsKey);
  const upstream = createServer((req, res) => {
    let bytes = 0;
    req.on("data", (chunk) => {
      bytes += chunk.length;
    });
    req.on("end", () => res.end(String(bytes)));
  });
  const url = new URL(lab.origin);
  const gateway = createGateway(
    "private",
    url,
    password(),
    (name: string) => (name === "public.key" ? key : cert),
    await listen(t, upstream),
    undefined,
  );
  const port = await listen(t, gateway);
  async function send(method: string, path: string, body: string, chunked = false) {
    return new Promise<{ status: number | undefined; bytes?: number }>((resolve, reject) => {
      const query = request(
        {
          hostname: "127.0.0.1",
          servername: url.hostname,
          port,
          key,
          cert,
          ca: cert,
          agent: false,
          method,
          path,
          headers: { host: url.host, "content-type": "application/json" },
        },
        (res) => {
          let data = "";
          res.setEncoding("utf8").on("data", (part) => {
            data += part;
          });
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              bytes: res.statusCode === 200 ? Number(data) : undefined,
            }),
          );
        },
      );
      query.on("error", reject);
      if (chunked) query.write(body.slice(0, -1));
      query.end(chunked ? body.slice(-1) : body);
    });
  }
  const id = randomUUID();
  for (const [method, path, body, limit] of [
    ["POST", `${admin}tokens`, create, 65536],
    ["PATCH", `${admin}tokens/${id}`, edit, 65536],
    ["PUT", `${admin}policies`, "{}", 131072],
    ["PUT", `${admin}policies/tests`, "{}", 131072],
    ["PUT", "/api/management/v1/policies", "{}", 131072],
    ["POST", verify, "{}", 32768],
    ["POST", `${admin}session/verify`, "{}", 32768],
    ["POST", `${admin}session`, "{}", 32768],
    ["POST", "/api/v1/identity/factor/options", "{}", 32768],
    ["POST", `${admin}tokens/${id}/rotate`, "{}", 32768],
    ["POST", `${admin}tokens/${id}`, "{}", 32768],
    ["PATCH", `${admin}tokens`, "{}", 32768],
    ["POST", `${admin}session/login`, "{}", 32768],
  ] as const) {
    const full = pad(body, limit);
    assert.deepEqual(await send(method, path, full), { status: 200, bytes: limit }, path);
    for (const chunked of [false, true]) {
      assert.equal((await send(method, path, `${full} `, chunked)).status, 413, path);
    }
  }
});

test("admin limits · enforce declared and streamed bytes before authentication", async (t) => {
  const lab = await memberLab(t);
  const ingress = password();
  const server = createAuthority(lab.pool, { ...lab.config, privateIngressKey: ingress });
  const id = randomUUID();
  for (const [method, path, body, limit] of [
    ["POST", `${admin}tokens`, create, 65536],
    ["PATCH", `${admin}tokens/${id}`, edit, 65536],
    ["PUT", `${admin}policies`, "{}", 131072],
    ["PUT", `${admin}policies/tests`, "{}", 131072],
    ["POST", verify, "{}", 16384],
    ["POST", `${admin}session`, "{}", 16384],
    [
      "POST",
      `${admin}session/verify`,
      JSON.stringify({ ticket: "a".repeat(24), action: "options" }),
      16384,
    ],
    ["POST", `${admin}tokens/${id}/rotate`, "{}", 8192],
    ["POST", `${admin}tokens/approvals/${id}/approve`, "{}", 8192],
    ["POST", `${admin}tokens/${id}`, "{}", 8192],
    ["PATCH", `${admin}tokens`, "{}", 8192],
    ["PUT", `${admin}verification`, "{}", 8192],
    ["POST", `${admin}session/activity`, "{}", 8192],
  ] as const) {
    const send = async (text?: string, declared?: number) => {
      const response = await server.handle(
        new Request(origin + path, {
          method,
          body: text,
          headers: {
            origin,
            "x-seer-private-ingress": ingress,
            "content-type": "application/json",
            ...(declared === undefined ? {} : { "content-length": String(declared) }),
          },
        }),
      );
      return response.status;
    };
    const full = pad(body, limit);
    const denied = path === `${admin}session/verify` ? 403 : 401;
    assert.equal(await send(body), denied, path);
    assert.equal(await send(full, limit), denied, path);
    assert.equal(await send(`${full} `), 400, path);
    assert.equal(await send(`${full} `, 1), 400, path);
    assert.equal(await send(body, limit + 1), 400, path);
    assert.equal(await send(undefined, limit + 1), 400, path);
  }
});

test("admin bodies · large token and policy commands survive OTP and WebAuthn verification", async (t) => {
  const lab = await memberLab(t);
  const ingress = password();
  const server = createAuthority(lab.pool, {
    ...lab.config,
    privateIngressKey: ingress,
    trustClientIp: true,
  });
  const user = await registerUser(server, "directoryowner", { totp: true });
  assert.ok(user.totp);
  const totp = user.totp;
  await server.db.insert(authorityAdmin).values({ userId: user.id });
  await server.db.insert(oauthClient).values(
    apps.map((clientId) => ({
      id: clientId,
      clientId,
      redirectUris: [`${clientOrigin}/callback`],
    })),
  );
  await server.db.insert(clientPolicy).values(
    apps.map((clientId) => ({
      clientId,
      purpose: "reader" as const,
    })),
  );
  let cookie = (await privateHeaders(server.auth, user.id)).get("cookie") ?? "";
  function send(path: string, body: string, method = "POST", extra: Record<string, string> = {}) {
    return server.handle(
      new Request(origin + path, {
        method,
        headers: {
          origin,
          cookie,
          "content-type": "application/json",
          "x-seer-private-ingress": ingress,
          ...extra,
        },
        body,
      }),
    );
  }
  const key = hardwareKey(origin);
  const registration = await send(
    "/api/v1/identity/factor/register-options",
    JSON.stringify({
      name: "USB",
      password: user.password,
      code: totp.generate(),
    }),
  );
  assert.equal(registration.status, 200);
  const attestation = key.register(await registration.json());
  assert.equal(
    (await send("/api/v1/identity/factor/register", JSON.stringify(attestation))).status,
    200,
  );

  async function prove(path: string, subject: object) {
    const options = await send(path, JSON.stringify({ ...subject, action: "options" }));
    assert.equal(options.status, 200);
    const securityKey = key.authenticate(await options.json());
    const proof = pad(JSON.stringify({ ...subject, securityKey }), 16384);
    assert.equal((await send(path, `${proof} `)).status, 400);
    return send(path, proof);
  }
  const opened = await prove(`${admin}session`, {});
  assert.equal(opened.status, 200);
  cookie += `; ${sessionCookie(opened.headers)}`;
  async function commit(path: string, method: string, body: string, version?: number) {
    const headers = {
      "idempotency-key": randomUUID(),
      ...(version ? { "if-match": `"${version}"` } : {}),
    };
    const submit = (text = body) => send(admin + path, text, method, headers);
    const limit = path.startsWith("tokens") ? 65536 : 131072;
    assert.equal((await submit(pad(body, limit + 1))).status, 400);
    const before = await submit();
    assert.equal(before.status, 403, path);
    const { code, challenge } = await before.json();
    assert.equal(code, "step_up_required");
    const methods = await send(verify, JSON.stringify({ challenge, action: "methods" }));
    assert.deepEqual((await methods.json()).methods, ["OTP", "SecurityKey"]);
    assert.equal((await submit()).status, 403);
    const proof =
      path === "tokens"
        ? await send(
            verify,
            JSON.stringify({ challenge, code: totp.generate({ timestamp: Date.now() + 30000 }) }),
          )
        : await prove(verify, { challenge });
    assert.equal(proof.status, 204);
    if (path === "tokens") {
      const changed = body.replace('"confirm"', '"automatic"');
      assert.equal((await submit(changed)).status, 409);
    }
    const result = await submit();
    assert.equal(result.status, path === "tokens" ? 201 : 200);
    return result.json();
  }
  assert.ok(Buffer.byteLength(create) > 32768 && Buffer.byteLength(edit) > 32768);
  const { token } = await commit("tokens", "POST", create);
  assert.deepEqual(token.apps, apps);
  assert.deepEqual(token.networks, config.networks);
  const edited = await commit(`tokens/${token.id}`, "PATCH", edit, token.version);
  assert.equal(edited.token.mode, "automatic");
  assert.equal(edited.token.version, 2);
  assert.deepEqual(edited.token.scopes, appScopes);
  const book = {
    rules: [],
    sets: [],
    apps: apps.map((clientId) => ({
      clientId,
      registeredGroup: false,
      minutes: 10080,
      fallback: false,
      privateNetwork: false,
      mfa: false,
      order: [],
      origins: [clientOrigin],
    })),
  };
  const tests = apps.slice(0, 200).map((clientId) => ({
    id: clientId,
    name: "测".repeat(80),
    userId: user.id,
    clientId,
    network: "public",
    proof: "missing",
    expected: "deny",
  }));
  const policy = JSON.stringify({ book, testVersion: 1 });
  const suite = JSON.stringify({ tests });
  t.diagnostic(
    `JSON bytes: create=${Buffer.byteLength(create)} edit=${Buffer.byteLength(edit)} policy=${Buffer.byteLength(policy)} suite=${Buffer.byteLength(suite)}`,
  );
  // Pad only the remaining space to exercise exactly 128 KiB on both submissions.
  assert.equal((await commit("policies", "PUT", pad(policy, 131072), 1)).version, 2);
  assert.equal((await commit("policies/tests", "PUT", pad(suite, 131072), 1)).version, 2);
});
