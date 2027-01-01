import { and, eq } from "drizzle-orm";
import { z } from "zod";
import { emailCodeLifetimeSeconds, emailResendIntervalMs } from "@/lib/email-code";
import { registeredFrame } from "../access/rules";
import type { createAuthority, Settings } from "../authority";
import { readBody } from "../body";
import { pending } from "../db/schema";
import { cookieValue, domainEmail, inspectProof } from "../identity/common";
import { pendingFactor } from "../identity/login";
import { frameVerification, securityKeyProof } from "../identity/verification";
import { closeStep, flowId, readStep, saveStep } from "./browser-step";
import { newFlow } from "./flow";
import { requestFrameOrigin } from "./frame-origin";
import { embeddedPage, type FrameApp, type FrameView } from "./frame-view";
import { type DisplayStep, describeStep } from "./presentation";
import { type Authorization, signedFields, validateRequest } from "./request";

type Authority = ReturnType<typeof createAuthority>;
const path = "/api/v1/frame";
const reject = (status = 404) =>
  new Response(null, {
    status,
    headers: {
      "cache-control": "private, no-store",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
    },
  });
const challenge = z.object({
  id: flowId,
  flow: flowId,
  email: domainEmail,
  loginOnly: z.boolean().optional(),
});

// Never share unpartitioned issuer cookies with an embedded application.
// Only forward the session and this attempt's proofs. A different login must
// not log out the previous identity or delete its other sign-in attempts.
const sessionName = "__Secure-seer.session_token";
const frameSession = "__Host-seer.frame-session";
function credentials(source: Headers, flow?: string, ticket?: string, session = true) {
  const rows: string[] = [];
  function add(name: string, alias = name) {
    const value = cookieValue(source, name);
    if (value) rows.push(`${alias}=${value}`);
  }
  if (session) add(frameSession, sessionName);
  if (flow) add(`__Host-seer.flow.${flow}`);
  if (ticket && flowId.safeParse(ticket).success) {
    add(`__Host-seer.email.${ticket}`);
    add(`__Host-seer.factor.${ticket}`);
    add(`__Host-seer.key.${ticket}`);
  }
  return rows.join("; ");
}

function responseCookies(response: Response) {
  return response.headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

function forwardCookies(target: Response, response: Response) {
  for (const line of response.headers.getSetCookie()) {
    if (
      !/^(__Host-seer\.(flow|email|factor|key)\.[\w-]{24}|__Secure-seer\.session_token)=/.test(
        line,
      ) ||
      /;\s*domain=/i.test(line) ||
      !/;\s*secure(?:;|$)/i.test(line) ||
      !/;\s*httponly(?:;|$)/i.test(line)
    )
      continue;
    const cookie = line
      .replace(/^__Secure-seer\.session_token=/, `${frameSession}=`)
      .replace(/;\s*samesite=[^;]*/gi, "");
    target.headers.append("set-cookie", `${cookie}; SameSite=None; Partitioned`);
  }
  return target;
}

function redirect(location: string, response: Response) {
  return forwardCookies(
    new Response(null, {
      status: 303,
      headers: {
        location,
        "cache-control": "private, no-store",
        "referrer-policy": "no-referrer",
      },
    }),
    response,
  );
}

// A primary proof with a pending native challenge has no logged-in subject
// yet. Rotate its handle and preserve the original signed expiry. Never carry
// a pending ticket, a browser selection or a verification across the switch.
async function restart(server: Authority, settings: Settings, headers: Headers, step: DisplayStep) {
  return server.db.transaction(async (tx) => {
    const old = await readStep(tx, settings.secret, headers, step.id);
    if (!old || !(await old.claim())) return reject(403);
    const { query } = old.flow;
    const { id } = newFlow(new URLSearchParams(query));
    const cookie = await saveStep(tx, settings.secret, { id, query, stage: "login" }, false);
    if (!cookie) throw new Error("Expired authorization");
    await tx
      .update(pending)
      .set({ id })
      .where(and(eq(pending.id, step.id), eq(pending.state, "selecting")));
    await old.finish();
    const response = Response.json({ location: `${settings.origin}/sign-in?flow=${id}` });
    response.headers.append("set-cookie", closeStep(step.id));
    response.headers.append("set-cookie", cookie);
    return response;
  });
}

async function interaction(
  server: Authority,
  settings: Settings,
  headers: Headers,
  form: URLSearchParams,
  step: DisplayStep,
  app: FrameApp,
) {
  const flow = step.id;
  const action = form.get("action");
  const ticket = form.get("ticket") ?? "";
  const code = form.get("code");
  let factor: object = { code };
  if (form.has("securityKey")) {
    if (form.has("code") || (action !== "totp" && action !== "complete")) return;
    try {
      const parsed = securityKeyProof.safeParse(JSON.parse(form.get("securityKey") ?? ""));
      if (!parsed.success) return;
      factor = { securityKey: parsed.data };
    } catch {
      return;
    }
  }
  const post = (endpoint: string, body: object) =>
    server.handle(
      new Request(settings.origin + endpoint, {
        method: "POST",
        headers,
        body: JSON.stringify(body),
      }),
    );
  const identity = (endpoint: string, body: object) => post(`/api/v1/identity/${endpoint}`, body);
  const dispatch = (payload: object) => post("/api/v1/interaction", { flow, action, ...payload });
  let view: FrameView = { step };
  let result: Response;
  if (action === "cancel") result = await dispatch({});
  else if (action === "switch") {
    result = step.identity ? await dispatch({}) : await restart(server, settings, headers, step);
  } else if (
    step.stage === "consent" &&
    action === "consent" &&
    ["true", "false"].includes(form.get("accept") ?? "")
  ) {
    result = await dispatch({
      accept: form.get("accept") === "true",
      shareProfile: step.scopes.includes("profile") ? form.get("shareProfile") === "on" : undefined,
    });
  } else if (step.stage === "totp" && action === "totp") result = await dispatch(factor);
  else if (step.stage !== "login") return;
  else if (action === "login") {
    view.panel = "password";
    result = await dispatch({ email: form.get("email"), password: form.get("password") });
  } else if (action === "passkey") {
    if (!flowId.safeParse(ticket).success) return;
    let response: unknown;
    try {
      response = JSON.parse(form.get("assertion") ?? "");
    } catch {
      return;
    }
    result = await identity("passkey/login", { id: ticket, response });
  } else if (!app.mail && action !== "complete") return;
  else if (action === "forgot") {
    result = await identity("forgot-password", { flow, email: form.get("email") });
    if (result.ok) return { view: { step, panel: "sent" } as FrameView, result };
  } else if (action === "complete") {
    const proof = await pendingFactor({ db: server.db, settings }, headers, ticket);
    if (!proof || proof.data.flow !== flow || !["email", "passkey"].includes(proof.data.method))
      return;
    result = await identity("complete-login", { ticket, ...factor });
  } else {
    async function emailProof(source: Headers, id: string) {
      if (!flowId.safeParse(id).success) return;
      const token = cookieValue(source, `__Host-seer.email.${id}`);
      const proof = token && (await inspectProof(server.db, "email-login", token, challenge));
      if (!proof || proof.data.flow !== flow || proof.data.id !== id) return;
      // email/start replaces the proof with a fresh five-minute expiry. The row's
      // creation time survives resends and its update time changes on wrong guesses.
      const issuedAt = proof.expiresAt.getTime() - emailCodeLifetimeSeconds * 1000;
      return { ...proof.data, resendAt: issuedAt + emailResendIntervalMs };
    }
    let email = form.get("email") ?? "";
    let loginOnly = app.managed || action === "bound";
    if (["verify", "resend", "create", "back"].includes(action ?? "")) {
      const proof = await emailProof(headers, ticket);
      if (!proof) return;
      email = proof.email;
      loginOnly = !!proof.loginOnly || app.managed;
      if (action === "verify" || action === "resend") {
        view = { step, panel: "email", ticket, address: email, resendAt: proof.resendAt };
        if (action === "resend" && proof.resendAt > Date.now())
          return { view, result: new Response(null) };
      }
    }
    if (action === "email" || action === "bound" || action === "resend") {
      result = await identity("email/start", {
        flow,
        email,
        ...(loginOnly ? { loginOnly: true } : {}),
      });
      if (result.ok) {
        const id = (await result.json()).ticket;
        const proof = await emailProof(new Headers({ cookie: responseCookies(result) }), id);
        if (!proof) return;
        view = { step, panel: "email", ticket: id, address: proof.email, resendAt: proof.resendAt };
        return { view, result };
      }
    } else if (action === "back") {
      result = await identity("email/cancel", { ticket });
      if (result.ok) return { view, result };
    } else if (action === "verify") {
      result = await identity("email/verify", { ticket, code });
    } else if (action === "create" && !loginOnly) {
      view = { step, panel: "signup", ticket };
      result = await identity("email/create", { ticket, username: form.get("username") });
    } else return;
  }
  const data = await result.json().catch(() => null);
  if (result.ok) {
    if (data?.signup === true && action === "verify" && !app.managed)
      return { result, view: { step, panel: "signup", ticket } as FrameView };
    if (typeof data?.location !== "string") return;
    if (data.challenge === "totp") {
      const factorId = /^\/sign-in\/factor\?ticket=([\w-]{24})$/.exec(data.location)?.[1];
      if (!factorId) return;
      return { result, view: { step, panel: "factor", ticket: factorId } as FrameView };
    }
    return { result, location: data.location as string };
  }
  switch (data?.code) {
    case "invalid_credentials":
      view = {
        step,
        error: "登录失败。请核对登录信息，或换一种登录方式。",
        panel: action === "login" ? "password" : undefined,
      };
      break;
    case "invalid_challenge":
    case "invalid_code":
      view.error = "验证未通过，请重试。若使用验证码，请输入最新的 6 位数字。";
      break;
    case "expired_code":
      view = { step, error: "邮箱验证已失效。请重新输入邮箱，获取新验证码。" };
      break;
    case "username_unavailable":
      view.error = "用户名已被使用，请换一个。";
      break;
    case "invalid_request":
      view.error = "请检查输入后重试。";
      break;
    default:
      view = { panel: "expired" };
  }
  if (view.panel === "password") view.identifier = form.get("email")?.slice(0, 254);
  return { result, view };
}

function safeCallback(target: URL, query: Authorization, origin: string) {
  const params = target.searchParams;
  if (
    target.origin + target.pathname !== query.redirect_uri ||
    params.size !== new Set(params.keys()).size ||
    params.get("state") !== query.state ||
    params.get("iss") !== `${origin}/api/auth` ||
    params.has("error") === params.has("code") ||
    !(params.get("code") || params.get("error"))
  )
    return;
  // Only standard result fields may leave the isolated origin.
  const destination = new URL(query.redirect_uri);
  for (const key of ["code", "error", "state", "iss"]) {
    const value = params.get(key);
    if (value) destination.searchParams.set(key, value);
  }
  return destination.href;
}

export async function embeddedFrame(server: Authority, settings: Settings, req: Request) {
  const { origin } = settings;
  const frameOrigin = requestFrameOrigin(settings, req.headers);
  const url = new URL(req.url);
  const dest = req.headers.get("sec-fetch-dest");
  const factorRead = req.method === "POST" && dest === "empty";
  if (!frameOrigin || url.pathname !== path || (dest !== "iframe" && !factorRead)) return reject();
  const post = req.method === "POST";
  if (
    post &&
    (url.search ||
      req.headers.get("origin") !== frameOrigin ||
      req.headers.get("sec-fetch-site") !== "same-origin" ||
      req.headers.get("content-type")?.split(";")[0] !== "application/x-www-form-urlencoded")
  )
    return reject(403);
  if (!post && req.method !== "GET") return reject(405);
  const form = new URLSearchParams(post ? await readBody(req, 16384) : undefined);
  const method = form.get("action");
  if (
    factorRead !==
    (method === "factor-methods" || method === "factor-options" || method === "passkey-options")
  )
    return reject(403);
  if (factorRead && [...form.keys()].some((key) => !["flow", "ticket", "action"].includes(key)))
    return reject(400);
  const params = url.searchParams;
  if (
    form.size !== new Set(form.keys()).size ||
    params.size !== new Set(params.keys()).size ||
    params.has("prompt") ||
    params.has("seer_method")
  )
    return reject(400);
  const continuing = post || params.has("flow");
  const id = (post ? form : params).get("flow") ?? "";
  if (continuing && !flowId.safeParse(id).success) return reject(400);
  const headers = new Headers({ host: new URL(origin).host });
  for (const key of ["user-agent", "x-seer-client-ip"]) {
    const value = req.headers.get(key);
    if (value) headers.set(key, value);
  }
  // A public frame stays public even when reached through the private listener.
  const ingress = req.headers.get("x-seer-private-ingress");
  if (frameOrigin === settings.privateFrameOrigin && ingress)
    headers.set("x-seer-private-ingress", ingress);
  headers.set("cookie", credentials(req.headers, id));
  const proof = continuing ? await readStep(server.db, settings.secret, headers, id) : undefined;
  if (continuing && !proof) {
    // With third-party storage disabled the HttpOnly step never comes back.
    // The registered parent is sufficient for a credential-free help page only.
    const parent = params.get("parent");
    const client = params.get("client_id");
    if (
      !post &&
      params.size === 3 &&
      parent &&
      client &&
      URL.canParse(parent) &&
      new URL(parent).origin === parent &&
      (await registeredFrame(server.db, client, parent))
    )
      return embeddedPage(
        {
          name: "SEER",
          callback: `${parent}/`,
          managed: false,
          privateNetwork: false,
          mail: false,
        },
        { panel: cookieValue(headers, `__Host-seer.flow.${id}`) ? "expired" : "blocked" },
        403,
      );
    return reject(403);
  }
  const authorization = proof
    ? new URLSearchParams(signedFields(new URLSearchParams(proof.flow.query)))
    : params;
  const network = server.privateRequest(headers);
  const client = await validateRequest(server.db, authorization, network, server.catalog);
  if (!client) {
    // Check the entire request again without the network constraint solely
    // to distinguish private-only apps from malformed/unregistered requests.
    // Never dispatch a request or display a form on this path.
    if (!network) {
      const restricted = await validateRequest(server.db, authorization, true, server.catalog);
      if (restricted) {
        const { redirect_uri: callback, client_id } = restricted.query;
        const parent = new URL(callback).origin;
        if (await registeredFrame(server.db, client_id, parent))
          return embeddedPage(
            { callback, name: "SEER", managed: true, privateNetwork: true, mail: false },
            { panel: "network" },
            403,
          );
      }
    }
    return reject(403);
  }
  const query = client.query;
  const callback = query.redirect_uri;
  const parent = new URL(callback).origin;
  if (
    new URL(callback).hostname === new URL(frameOrigin).hostname ||
    (proof &&
      !post &&
      (params.size !== 3 ||
        params.get("parent") !== parent ||
        params.get("client_id") !== query.client_id)) ||
    !(await registeredFrame(server.db, query.client_id, parent))
  )
    return reject(403);
  const app: FrameApp = {
    callback,
    name: client.name,
    mail: !!settings.mailer,
    managed: client.purpose !== "reader",
    privateNetwork: network,
  };
  const expired = () => embeddedPage(app, { panel: "expired" }, 403);
  function unavailable(response?: Response) {
    const limited = response?.status === 429;
    const page = embeddedPage(
      app,
      {
        panel: "unavailable",
        retry: !post && !limited,
        error: limited ? "尝试次数过多，登录暂时受限。" : undefined,
      },
      limited ? 429 : 503,
    );
    if (limited) page.headers.set("retry-after", response?.headers.get("retry-after") ?? "60");
    return page;
  }
  async function begin(reuse: boolean) {
    const fields = new URLSearchParams(authorization);
    fields.set("prompt", reuse ? "select_account" : "consent");
    if (!reuse) headers.delete("cookie");
    return server.handle(new Request(`${origin}/api/auth/oauth2/authorize?${fields}`, { headers }));
  }
  try {
    let result: Response;
    let location: string | null;
    if (proof) {
      const step = await describeStep(server, settings, headers, id, callback);
      if (!step) return expired();
      if (!post) return embeddedPage(app, { step });
      headers.set("origin", origin);
      headers.set("content-type", "application/json");
      headers.set(
        "cookie",
        credentials(req.headers, id, form.get("ticket") ?? "", !!step.identity),
      );
      const context = { origin: frameOrigin, parent, flow: id };
      if (factorRead && method === "passkey-options") {
        if (step.stage !== "login" || form.has("ticket")) return reject(403);
        const result = await frameVerification.run(context, () =>
          server.handle(
            new Request(origin + "/api/v1/identity/passkey/login-options", {
              method: "POST",
              headers,
              body: JSON.stringify({ flow: id }),
            }),
          ),
        );
        if (!result.ok) return reject(result.status);
        return forwardCookies(
          Response.json(await result.json(), { headers: { "cache-control": "private, no-store" } }),
          result,
        );
      }
      if (factorRead) {
        // Only the already validated partition and registered parent may
        // inspect the current primary proof. A fetch never advances a step.
        const ticket = form.get("ticket");
        if (ticket !== null) {
          if (step.stage !== "login") return reject(403);
          const pending = await pendingFactor({ db: server.db, settings }, headers, ticket);
          if (
            !pending ||
            pending.data.flow !== id ||
            !["email", "passkey"].includes(pending.data.method)
          )
            return reject(403);
        } else if (step.stage !== "totp") return reject(403);
        const action = method === "factor-methods" ? "methods" : "options";
        return frameVerification.run(context, () =>
          server.handle(
            new Request(`${origin}/api/v1/identity/factor/${action}`, {
              method: "POST",
              headers,
              body: JSON.stringify(ticket ? { ticket } : { flow: id }),
            }),
          ),
        );
      }
      const outcome = await frameVerification.run(context, () =>
        interaction(server, settings, headers, form, step, app),
      );
      if (!outcome) return expired();
      result = outcome.result;
      if (result.status === 429 || result.status >= 500) return unavailable(result);
      if (outcome.view) return forwardCookies(embeddedPage(app, outcome.view), result);
      location = outcome.location ?? null;
    } else {
      result = await begin(true);
      if (result.status === 429 || result.status >= 500) return unavailable(result);
      location = result.headers.get("location");
    }
    if (!location) return expired();
    let to = new URL(location, origin);
    if (to.hash || to.username || to.password) return expired();
    if (!(await registeredFrame(server.db, query.client_id, parent))) return reject(403);
    if (to.origin !== origin) {
      const destination = safeCallback(to, query, origin);
      if (!destination || (to.searchParams.has("code") && form.get("action") !== "consent"))
        return expired();
      if (
        to.searchParams.get("error") !== "access_denied" ||
        ["cancel", "consent"].includes(form.get("action") ?? "")
      )
        return redirect(destination, result);
      // An existing, ineligible identity must not be selected again. Open a
      // fresh signed login step without its session, never auto-submit it.
      result = await begin(false);
      const retry = result.headers.get("location");
      if (!retry) return unavailable(result);
      to = new URL(retry, origin);
      if (
        to.origin !== origin ||
        to.pathname !== "/sign-in" ||
        to.hash ||
        to.username ||
        to.password
      )
        return expired();
      const fresh = to.searchParams.get("flow");
      if (!fresh || !flowId.safeParse(fresh).success || to.searchParams.size !== 1)
        return expired();
      const h = new Headers(headers);
      h.set("cookie", responseCookies(result));
      const step = await describeStep(server, settings, h, fresh, callback);
      return step
        ? forwardCookies(embeddedPage(app, { step, panel: "denied" }), result)
        : expired();
    }
    const flow = to.searchParams.get("flow");
    if (
      !["/sign-in", "/consent", "/challenge"].includes(to.pathname) ||
      to.searchParams.size !== 1 ||
      !flow ||
      !flowId.safeParse(flow).success
    )
      return expired();
    const destination = new URL(path, frameOrigin);
    destination.search = new URLSearchParams({
      flow,
      client_id: query.client_id,
      parent,
    }).toString();
    return redirect(destination.href, result);
  } catch {
    return unavailable();
  }
}
