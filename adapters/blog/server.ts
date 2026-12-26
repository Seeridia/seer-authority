import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { type ClientOptions, connect, type Method, methods, type Session } from "./protocol";

const sessionCookie = "__Host-seer.site";
const attemptPrefix = "__Host-seer.login.";
const lifetime = 600_000;
const random = () => randomBytes(32).toString("base64url");
const handle = (state: string) => createHash("sha256").update(state).digest("base64url");
const start = z.strictObject({
  method: methods,
  mode: z.enum(["popup", "page", "embedded"]),
  target: z.string().min(1).max(64),
});
const query = z.strictObject({ attempt: z.string().regex(/^[\w-]{43}$/) });
const empty = z.strictObject({});
const noCache = {
  "cache-control": "private, no-store",
  "referrer-policy": "no-referrer",
  "x-content-type-options": "nosniff",
  "content-security-policy": "default-src 'none'; frame-ancestors 'none'; base-uri 'none'",
};
export function json(data: unknown, status = 200) {
  return Response.json(data, { status, headers: noCache });
}
function cookie(req: Request, name: string) {
  const matches = (req.headers.get("cookie") ?? "")
    .split(/;\s*/)
    .filter((part) => part.startsWith(`${name}=`));
  return matches.length === 1 ? matches[0]?.slice(name.length + 1) : undefined;
}
function setCookie(res: Response, name: string, value: string, seconds = 0, embedded = false) {
  const sameSite = embedded ? "None; Partitioned" : "Lax";
  res.headers.append(
    "set-cookie",
    `${name}=${value}; Secure; HttpOnly; Path=/; SameSite=${sameSite}; Max-Age=${seconds}`,
  );
}
export async function sameOriginBody(req: Request, origin: string) {
  const url = new URL(req.url);
  const site = req.headers.get("sec-fetch-site");
  if (
    req.method !== "POST" ||
    url.origin !== origin ||
    url.search ||
    req.headers.get("origin") !== origin ||
    (site && site !== "same-origin") ||
    req.headers.get("content-type")?.split(";")[0]?.trim() !== "application/json" ||
    !req.body
  )
    return;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 16384) {
      await reader.cancel();
      return;
    }
    chunks.push(value);
  }
  return JSON.parse(Buffer.concat(chunks).toString("utf8")) as unknown;
}

export type SiteOptions = ClientOptions & { destinations: Record<string, string> };

// One instance per Node process. Destinations are trusted, exact site paths, never return URLs
// from the browser. No session is issued until the initiating page consumes a bound result.
export async function createSeerAdapter(options: SiteOptions) {
  const { origin } = options;
  const destinations = new Map(Object.entries(options.destinations));
  for (const path of destinations.values()) {
    const url = new URL(path, origin);
    if (
      url.origin !== origin ||
      url.pathname !== path ||
      path.startsWith("//") ||
      path === "/callback" ||
      path.startsWith("/embed/")
    )
      throw new Error("Invalid destination");
  }
  const oidc = await connect(options);
  type Attempt = {
    checks: Awaited<ReturnType<typeof oidc.begin>>["checks"];
    binding: string;
    previous?: string;
    method: Method;
    destination: string;
    mode: "popup" | "page" | "embedded";
    frame?: string;
    expires: number;
    result: "waiting" | "checking" | "denied" | "failed" | Session;
  };
  const attempts = new Map<string, Attempt>();
  const sessions = new Map<string, Session>();

  function discard(id: string) {
    const current = attempts.get(id);
    attempts.delete(id);
    if (current && typeof current.result === "object") void oidc.release(current.result);
  }
  function sweep() {
    const now = Date.now();
    for (const [id, attempt] of attempts) if (attempt.expires <= now) discard(id);
    for (const [id, session] of sessions) if (session.expires <= now) sessions.delete(id);
  }
  function bound(req: Request, id: string) {
    const attempt = attempts.get(id);
    if (attempt && cookie(req, attemptPrefix + id) === attempt.binding) return attempt;
  }

  function invalidCallback() {
    return new Response(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>登录请求已失效</title><h1>登录请求已失效</h1><p>请关闭此窗口，回到原页面重新登录。若在当前页登录，请返回原页面继续操作。</p></html>',
      { status: 403, headers: { ...noCache, "content-type": "text/html; charset=utf-8" } },
    );
  }

  async function callback(req: Request, url: URL) {
    const state = url.searchParams.get("state");
    if (!state || !/^[\w-]{43}$/.test(state) || url.searchParams.getAll("state").length !== 1)
      return invalidCallback();
    const id = handle(state);
    const attempt = bound(req, id);
    if (attempt?.result !== "waiting") return invalidCallback();
    attempt.result = "checking";
    if (attempt.expires > Date.now()) {
      const result = await oidc.redeem(url, attempt.checks).catch(() => "failed" as const);
      // Cancellation, timeout and logout also win while the token endpoint is in flight.
      if (attempts.get(id) === attempt && attempt.expires > Date.now()) attempt.result = result;
      else if (typeof result === "object") void oidc.release(result);
    }
    if (attempt.mode === "embedded")
      return new Response(
        "<!doctype html><html lang=zh-CN><meta charset=utf-8><title>正在确认登录</title><p>正在确认登录…</p></html>",
        {
          headers: {
            ...noCache,
            "content-type": "text/html; charset=utf-8",
            "content-security-policy":
              "default-src 'none'; base-uri 'none'; frame-ancestors 'self'",
          },
        },
      );
    const location =
      attempt.mode === "popup" ? "/embed/complete" : `${attempt.destination}#seer-result=${id}`;
    return new Response(null, { status: 303, headers: { ...noCache, location } });
  }

  async function viewer(req: Request) {
    if (new URL(req.url).origin !== origin) return;
    const key = cookie(req, sessionCookie);
    if (!key) return;
    const session = sessions.get(key);
    if (!session) return;
    const allowed = await oidc.check(session);
    if (sessions.get(key) !== session) return;
    if (allowed) return session.viewer;
    sessions.delete(key);
  }

  async function api(req: Request, path: string, body: unknown) {
    const previous = cookie(req, sessionCookie);
    if (path === "/embed/session" && empty.safeParse(body).success) {
      const user = await viewer(req);
      const res = json({ profile: user?.profile ?? null, expired: !!previous && !user });
      if (previous && !user) setCookie(res, sessionCookie, "");
      return res;
    }
    if (path === "/embed/logout" && empty.safeParse(body).success) {
      const session = previous && sessions.get(previous);
      if (previous) sessions.delete(previous);
      const res = json({ ok: true });
      setCookie(res, sessionCookie, "");
      for (const id of attempts.keys()) {
        if (!bound(req, id)) continue;
        discard(id);
        setCookie(res, attemptPrefix + id, "", 0, !!options.frameOrigin);
      }
      if (session) await oidc.release(session);
      return res;
    }
    if (path === "/embed/start") {
      const input = start.safeParse(body);
      const destination = input.success && destinations.get(input.data.target);
      if (!input.success || !destination) return json({ error: "invalid" }, 400);
      sweep();
      if (
        attempts.size >= 4096 ||
        sessions.size >= 10000 ||
        (req.headers.get("cookie")?.split(attemptPrefix).length ?? 0) > 8
      )
        return json({ error: "busy" }, 429);
      const embedded = input.data.mode === "embedded";
      if (
        embedded !== !!options.frameOrigin ||
        (embedded && !["seer", "switch"].includes(input.data.method))
      )
        return json({ error: "invalid" }, 400);
      const { url, checks } = await oidc.begin(input.data.method, embedded);
      const id = handle(checks.expectedState);
      const binding = random();
      attempts.set(id, {
        checks,
        binding,
        destination,
        previous,
        method: input.data.method,
        mode: input.data.mode,
        frame: embedded ? url : undefined,
        expires: Date.now() + lifetime,
        result: "waiting",
      });
      const res = json({ authorize: embedded ? `/embed/frame?attempt=${id}` : url, attempt: id });
      setCookie(res, attemptPrefix + id, binding, lifetime / 1000 + 60, embedded);
      return res;
    }
    if (path !== "/embed/finish" && path !== "/embed/cancel")
      return json({ error: "invalid" }, 400);
    const input = query.safeParse(body);
    if (!input.success) return json({ error: "invalid" }, 400);
    const id = input.data.attempt;
    const attempt = bound(req, id);
    if (!attempt) return json({ status: "expired" }, 410);
    function finish(status: string, profile?: Session["viewer"]["profile"]) {
      const res = json(profile ? { status, profile } : { status, method: attempt?.method });
      setCookie(res, attemptPrefix + id, "", 0, !!options.frameOrigin);
      return res;
    }
    if (
      path === "/embed/cancel" ||
      attempt.expires <= Date.now() ||
      previous !== attempt.previous
    ) {
      discard(id);
      return finish(path === "/embed/cancel" ? "cancelled" : "expired");
    }
    const result = attempt.result;
    if (result === "waiting" || result === "checking") return json({ status: result });
    if (typeof result === "string") {
      attempts.delete(id);
      return finish(result);
    }
    const allowed = await oidc.check(result);
    if (attempts.get(id) !== attempt) return json({ status: "expired" }, 410);
    if (!allowed || attempt.expires <= Date.now()) {
      discard(id);
      return finish("expired");
    }
    attempts.delete(id);
    const old = previous && sessions.get(previous);
    if (old && previous) {
      sessions.delete(previous);
      void oidc.release(old);
    }
    const key = random();
    sessions.set(key, result);
    const res = finish("signed-in", result.viewer.profile);
    setCookie(
      res,
      sessionCookie,
      key,
      Math.max(1, Math.floor((result.expires - Date.now()) / 1000)),
    );
    return res;
  }

  async function handleRequest(req: Request) {
    const url = new URL(req.url);
    if (url.origin !== origin || (req.headers.has("host") && req.headers.get("host") !== url.host))
      return json({ error: "invalid" }, 403);
    if (url.pathname === "/embed/frame") {
      const id = url.searchParams.get("attempt") ?? "";
      if (
        req.method !== "GET" ||
        req.headers.get("sec-fetch-dest") !== "iframe" ||
        req.headers.get("sec-fetch-site") !== "same-origin" ||
        url.searchParams.size !== 1 ||
        !query.safeParse({ attempt: id }).success
      )
        return json({ error: "invalid" }, 403);
      const current = bound(req, id);
      if (!current?.frame || current.expires <= Date.now() || current.result !== "waiting")
        return json({ error: "expired" }, 410);
      const location = current.frame;
      current.frame = undefined;
      return new Response(null, { status: 303, headers: { ...noCache, location } });
    }
    if (url.pathname === "/callback")
      return req.method === "GET" ? callback(req, url) : json({ error: "invalid" }, 405);
    if (!/^\/embed\/(start|finish|session|cancel|logout)$/.test(url.pathname)) return null;
    const body = await sameOriginBody(req, origin).catch(() => undefined);
    if (!body) return json({ error: "invalid" }, 403);
    return api(req, url.pathname, body).catch(() => json({ error: "unavailable" }, 503));
  }
  return { handle: handleRequest, viewer };
}
