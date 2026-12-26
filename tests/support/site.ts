import { randomBytes } from "node:crypto";
import type { IncomingMessage, ServerResponse } from "node:http";
import { createLocalJWKSet, jwtVerify } from "jose";
import { digest } from "../../src/server/provider/request";
import { admissionWindow, grant } from "./admission-window";
import type { Client } from "./fixtures";
import type { Lab } from "./https";
import { relyingParty } from "./protocol";

const random = () => randomBytes(32).toString("base64url");
const sessionName = "__Host-seer.site";
const requestName = (state: string) => `__Host-seer.request.${digest(state)}`;
const event = "http://schemas.openid.net/event/backchannel-logout";

function cookie(req: IncomingMessage, name: string) {
  return req.headers.cookie
    ?.split(/;\s*/)
    .find((item) => item.startsWith(`${name}=`))
    ?.slice(name.length + 1);
}
function setCookie(res: ServerResponse, name: string, value: string) {
  const flags = "; Secure; HttpOnly; Path=/; SameSite=Lax";
  res.appendHeader("Set-Cookie", `${name}=${value}${flags}${value ? "" : "; Max-Age=0"}`);
}
function redirect(res: ServerResponse, location: string) {
  res.writeHead(303, { location });
  res.end();
}
function reply(res: ServerResponse, status: number, message: string) {
  res.writeHead(status, { "content-type": "text/plain; charset=utf-8" });
  res.end(message);
}

type Session = {
  sid: string;
  sub: string;
  accessId: string;
  gate: ReturnType<typeof admissionWindow>;
};

// A complete confidential web client for the lab. No credentials, raw grants,
// session references or callback parameters are rendered in a test page.
export async function startSite(lab: Lab, client: Client) {
  const rp = await relyingParty(lab.issuer, client, lab.transport);
  const callbackPath = new URL(client.callback).pathname;
  type Checks = Awaited<ReturnType<typeof rp.begin>>["checks"];
  const attempts = new Map<
    string,
    { checks: Checks; binding: string; expires: number; destination: string }
  >();
  const sessions = new Map<string, Session>();
  const seen = new Set<string>();
  const results = {
    callbacks: 0,
    checks: 0,
    deliveries: 0,
    accepted: 0,
    dropped: 0,
    lastSession: "",
    lastSubject: "",
  };
  const keys = await lab.request(`${lab.issuer}/jwks`);
  if (!keys.ok) throw new Error("No provider keys");
  const keySet = createLocalJWKSet(await keys.json());
  let drop = false;

  function access(action: "exchange" | "check" | "release", payload: object) {
    if (action === "check") results.checks++;
    return lab.request(
      `${lab.serviceOrigin}/internal/v1/access/${action}`,
      "POST",
      {
        authorization: `Bearer ${client.service}`,
        "content-type": "application/json",
      },
      JSON.stringify(payload),
    );
  }

  async function callback(req: IncomingMessage, res: ServerResponse, url: URL) {
    const state = url.searchParams.get("state") ?? "";
    const pending = attempts.get(state);
    if (!pending || cookie(req, requestName(state)) !== pending.binding)
      return reply(res, 403, "unbound");
    attempts.delete(state);
    setCookie(res, requestName(state), "");
    if (
      pending.expires <= Date.now() ||
      url.searchParams.getAll("state").length !== 1 ||
      (url.searchParams.has("iss") && url.searchParams.get("iss") !== lab.issuer)
    )
      return redirect(res, "/denied");
    if (url.searchParams.has("error")) return redirect(res, "/denied");

    const { tokens, claims, profile } = await rp.redeem(url, pending.checks);
    if (
      !tokens.id_token ||
      typeof claims.sid !== "string" ||
      claims.aud !== client.id ||
      profile.sub !== claims.sub ||
      profile.email_verified !== true ||
      !profile.email
    )
      return redirect(res, "/denied");
    const exchange = await access("exchange", { idToken: tokens.id_token });
    if (exchange.status !== 201) return redirect(res, "/denied");
    const issued = grant.parse(await exchange.json());
    if (
      (client.purpose !== "reader" && issued.maxAgeSeconds !== 0) ||
      Date.parse(issued.expiresAt) <= Date.now()
    ) {
      return redirect(res, "/denied");
    }
    const old = cookie(req, sessionName);
    if (old) {
      const previous = sessions.get(old);
      previous?.gate.release();
      sessions.delete(old);
      if (previous) await access("release", { accessId: previous.accessId });
    }
    const local = random();
    sessions.set(local, {
      sid: claims.sid,
      sub: claims.sub,
      gate: admissionWindow(issued),
      accessId: issued.accessId,
    });
    results.callbacks++;
    results.lastSession = claims.sid;
    results.lastSubject = claims.sub;
    setCookie(res, sessionName, local);
    redirect(res, pending.destination);
  }

  async function logout(req: IncomingMessage, res: ServerResponse) {
    results.deliveries++;
    if (drop) {
      results.dropped++;
      return reply(res, 503, "unavailable");
    }
    let data = "";
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 16384) return reply(res, 400, "invalid");
    }
    const token = new URLSearchParams(data).get("logout_token");
    if (!token) return reply(res, 400, "invalid");
    const { payload } = await jwtVerify(token, keySet, {
      issuer: lab.issuer,
      audience: client.id,
      algorithms: ["RS256"],
      typ: "logout+jwt",
      maxTokenAge: 180,
      requiredClaims: ["iss", "aud", "sub", "sid", "iat", "exp", "jti", "events"],
    });
    if (
      payload.aud !== client.id ||
      !payload.jti ||
      "nonce" in payload ||
      !payload.events ||
      typeof payload.events !== "object" ||
      !(event in payload.events)
    )
      return reply(res, 400, "invalid");
    if (!seen.has(payload.jti)) {
      seen.add(payload.jti);
      results.accepted++;
      for (const [id, row] of sessions) {
        if (row.sid === payload.sid && row.sub === payload.sub) {
          row.gate.release();
          sessions.delete(id);
        }
      }
    }
    reply(res, 204, "");
  }

  lab.handlers.set(client.origin, async (req, res, url) => {
    const path = url.pathname;
    if (req.method === "POST" && path === "/logout/backchannel") return logout(req, res);
    if (req.method === "GET" && path === "/login") {
      const prompt = url.searchParams.get("prompt");
      const { url: authorize, checks } = await rp.begin(prompt ?? undefined);
      const binding = random();
      const destination = url.searchParams.get("return") === "/draft" ? "/draft" : "/account";
      attempts.set(checks.expectedState, {
        checks,
        binding,
        destination,
        expires: Date.now() + 600_000,
      });
      setCookie(res, requestName(checks.expectedState), binding);
      return redirect(res, authorize.href);
    }
    if (req.method === "GET" && path === callbackPath) return callback(req, res, url);
    if (path === "/denied") return reply(res, 403, "denied");
    const key = cookie(req, sessionName) ?? "";
    const session = sessions.get(key);
    if (!session) return reply(res, 401, "signed out");
    if (req.method === "POST" && path === "/logout" && req.headers.origin === client.origin) {
      session.gate.release();
      sessions.delete(key);
      setCookie(res, sessionName, "");
      const released = await access("release", { accessId: session.accessId });
      return reply(res, released.status, "");
    }
    if (req.method !== "GET" || !["/account", "/draft", "/live"].includes(path))
      return reply(res, 404, "unknown");
    const use = client.purpose === "reader" ? (path === "/live" ? "write" : "read") : "admin";
    const ok = await session.gate.check(use, () => access("check", { accessId: session.accessId }));
    if (!ok) {
      session.gate.release();
      sessions.delete(key);
      setCookie(res, sessionName, "");
      return reply(res, 403, "denied");
    }
    return reply(res, 200, "authorized");
  });
  return {
    results,
    dropNotifications: (value: boolean) => {
      drop = value;
    },
    sessions: () => sessions.size,
  };
}
