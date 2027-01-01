import { isIP } from "node:net";
import { betterAuth } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { toNextJsHandler } from "better-auth/next-js";
import type { Pool } from "pg";
import { accessEndpoint } from "./access/admission";
import { loginVersion } from "./access/eligibility";
import {
  changeEmail,
  disableAccount,
  enableClient,
  lockOwner,
  setMembership,
  withdraw,
} from "./access/revocation";
import type { Catalog } from "./admin/catalog";
import { management } from "./admin/endpoint";
import { isPrivate, trusted } from "./admin/ingress";
import { connect, type Database } from "./db";
import * as authSchema from "./db/auth-schema";
import { findIdentity, rejected } from "./identity/common";
import { connectionSettings, connectionVersion } from "./identity/connection-policy";
import { deviceRequest, logout } from "./identity/devices";
import { identityRequest } from "./identity/endpoint";
import type { GithubProvider } from "./identity/github";
import type { Mailer } from "./identity/mail";
import { deliverMail } from "./identity/outbox";
import { identityPlugins } from "./identity/plugins";
import { portal } from "./identity/portal";
import { portalContext } from "./identity/portal-context";
import type { Connection } from "./identity/providers";
import { allowNewSession, factorWindow, proveStepUp, recordFailure } from "./identity/totp";
import { managementAPI } from "./management/endpoint";
import { monitor } from "./ops/health";
import {
  authorization,
  beforeIssuance,
  beforeVerification,
  loginBinding,
  postLogin,
  resume,
  userInfoClaims,
} from "./provider/authorization";
import { forgetPreviousSteps } from "./provider/browser-step";
import { interact, navigate, newFlow } from "./provider/flow";
import { discovery, exchangeCode, userInfoResponse } from "./provider/http";
import { signedFields, validateRequest } from "./provider/request";
import { providerWrite, type Write } from "./provider/write";

export type Settings = {
  origin: string;
  secret: string;
  serviceOrigin?: string;
  portal?: "overview" | "security" | "apps";
  adminOrigin?: string;
  frameOrigin?: string;
  privateFrameOrigin?: string;
  privateIngressKey?: string;
  serviceIngressKey?: string;
  catalog?: Catalog;
  mailer?: Mailer;
  github?: GithubProvider;
  connections?: Connection[];
  trustClientIp?: boolean;
  allowPermanentTokens?: boolean;
};

export function configureIdentity(
  db: Database,
  settings: Settings,
  issuance?: Write,
  registration = false,
) {
  const { origin, secret } = settings;
  const issuer = `${origin}/api/auth`;
  return betterAuth({
    appName: "SEER Authority",
    baseURL: origin,
    basePath: "/api/auth",
    trustedOrigins: [origin],
    secret,
    database: drizzleAdapter(db, { provider: "pg", schema: authSchema, transaction: true }),
    emailAndPassword: { enabled: true, autoSignIn: !registration },
    account: { accountLinking: { disableImplicitLinking: true } },
    advanced: {
      useSecureCookies: true,
      cookiePrefix: "seer",
      ipAddress: { disableIpTracking: true },
    },
    session: { expiresIn: 7 * 86400, disableSessionRefresh: true },
    disabledPaths: ["/token"],
    databaseHooks: {
      session: {
        create: { before: (row, ctx) => allowNewSession(db, secret, row.userId, ctx?.body?.code) },
      },
      verification: {
        create: { before: async (row) => beforeVerification(db, row.value, row.createdAt) },
      },
    },
    logger: { disabled: true },
    // Propagate unexpected adapter exceptions to our redacting boundary.
    // The default HTTP router logs raw errors even when its logger is off.
    onAPIError: { throw: true },
    plugins: identityPlugins(issuer, {
      postLogin: postLogin(db),
      customUserInfoClaims: userInfoClaims(db, settings.catalog),
      customTokenResponseFields: beforeIssuance(issuance, settings.catalog),
    }),
  });
}

export function createAuthority(pool: Pool, settings: Settings) {
  const { origin, secret } = settings;
  if (
    !origin.startsWith("https://") ||
    new URL(origin).origin !== origin ||
    new URL(origin).hostname.endsWith(".") ||
    secret.length < 32
  )
    throw new Error("Expected a canonical HTTPS origin and a private Better Auth secret");
  const issuer = `${origin}/api/auth`;
  const db = connect(pool);
  const auth = configureIdentity(db, settings);
  const identity = {
    db,
    auth,
    settings,
    scoped: (tx: Database) => configureIdentity(tx, settings, undefined, true),
  };
  const next = toNextJsHandler(auth);
  const service = settings.serviceOrigin;
  if (
    service &&
    (!service.startsWith("https://") ||
      new URL(service).origin !== service ||
      new URL(service).hostname.endsWith(".") ||
      new URL(service).hostname === new URL(origin).hostname)
  )
    throw new Error("The private origin must be separate from the public issuer");
  if (settings.adminOrigin) {
    const alias = URL.parse(settings.adminOrigin);
    if (
      alias?.protocol !== "https:" ||
      alias.origin !== settings.adminOrigin ||
      alias.hostname.endsWith(".") ||
      isIP(alias.hostname.replace(/^\[|\]$/g, "")) ||
      [origin, service, settings.frameOrigin, settings.privateFrameOrigin].some(
        (value) => value && URL.parse(value)?.hostname === alias.hostname,
      )
    )
      throw new Error("The console origin must be a dedicated HTTPS hostname");
  }
  const health = monitor(pool, auth, issuer, settings.portal, settings.catalog);
  const access = accessEndpoint(db, issuer, () => auth.api.getJwks(), undefined, settings.catalog);
  async function handle(req: Request): Promise<Response> {
    const { pathname, host, searchParams } = new URL(req.url);
    if (service && (req.headers.get("host") ?? host) === new URL(service).host) {
      if (
        settings.serviceIngressKey &&
        !trusted(req.headers, "x-seer-service-ingress", settings.serviceIngressKey)
      )
        return new Response(null, { status: 404 });
      if (pathname.startsWith("/internal/health/"))
        return settings.serviceIngressKey ? health.probe(req) : new Response(null, { status: 404 });
      return access(req);
    }
    if ((req.headers.get("host") ?? host) !== new URL(origin).host)
      return Response.json({ error: "invalid_request" }, { status: 400 });
    if (pathname.startsWith("/api/management/v1/"))
      return managementAPI(identity, req, pathname.slice("/api/management/v1/".length));
    if (pathname.startsWith("/api/v1/admin/"))
      return management(identity, req, pathname.slice("/api/v1/admin/".length));
    if (pathname === "/api/v1/step-up/verify") return management(identity, req, "step-up/verify");
    if (/^\/api\/v1\/me\/(activity|apps|profile|consents(?:\/[^/]+)?)$/.test(pathname))
      return portal(identity, req, pathname.slice("/api/v1/me/".length));
    if (pathname.startsWith("/api/v1/me/"))
      return deviceRequest(identity, req, pathname.slice("/api/v1/me/".length));
    if (pathname.startsWith("/api/v1/identity/"))
      return identityRequest(identity, req, pathname.slice("/api/v1/identity/".length));
    switch (`${req.method} ${pathname}`) {
      case "GET /api/auth/.well-known/openid-configuration":
      case "GET /api/auth/.well-known/oauth-authorization-server":
      case "GET /.well-known/oauth-authorization-server/api/auth":
        return discovery(
          await next.GET(new Request(`${issuer}/.well-known/openid-configuration`)),
          pathname.endsWith("/openid-configuration"),
        );
      case "GET /api/auth/jwks":
        return next.GET(req);
      case "GET /api/auth/oauth2/userinfo":
        return userInfoResponse(await next.GET(req));
      case "GET /api/auth/oauth2/authorize": {
        // Optional, discoverable through the site adapter only. This hint
        // chooses a UI, never a user, callback, scope or authenticated state.
        const hint = searchParams.get("seer_method");
        if (hint !== null) {
          if (
            (hint !== "passkey" && !/^[a-z][a-z0-9-]{0,31}$/.test(hint)) ||
            searchParams.getAll("seer_method").length !== 1 ||
            searchParams.getAll("prompt").length > 1 ||
            (searchParams.has("prompt") && searchParams.get("prompt") !== "login")
          )
            return Response.json({ error: "invalid_request" }, { status: 400 });
          searchParams.delete("seer_method");
          searchParams.set("prompt", "login");
        }
        // Enforce a visible account choice and approval even for a returning user.
        const choose = searchParams.get("prompt") === "select_account";
        if (choose && searchParams.getAll("prompt").length === 1)
          searchParams.set("prompt", "consent");
        if (
          !(await validateRequest(
            db,
            searchParams,
            isPrivate(settings, req.headers),
            settings.catalog,
          ))
        )
          return Response.json({ error: "invalid_request" }, { status: 400 });
        if (
          hint &&
          hint !== "passkey" &&
          !(await connectionVersion(db, settings, hint, searchParams.get("client_id") ?? ""))
        )
          return Response.json({ error: "invalid_request" }, { status: 400 });
        const request =
          choose || hint
            ? new Request(`${issuer}/oauth2/authorize?${searchParams}`, { headers: req.headers })
            : req;
        return authorization.run(
          { ...newFlow(searchParams), choose, method: hint ?? undefined },
          async () => navigate(db, settings, await next.GET(request), false),
        );
      }
      case "POST /api/auth/oauth2/token":
        // A separate adapter bound to the current transaction keeps the
        // account lock through code consumption, validation and token storage.
        return exchangeCode(req, issuer, (request) =>
          providerWrite(db, (write) =>
            toNextJsHandler(configureIdentity(write.tx, settings, write)).POST(request),
          ),
        );
      case "POST /api/auth/sign-out":
        if (req.headers.get("origin") !== origin) return new Response(null, { status: 403 });
        return providerWrite(db, async ({ tx }) => {
          const service = identity.scoped(tx);
          const before = await service.api.getSession({ headers: req.headers });
          // Portal pages name their original session. A different tab may have
          // switched accounts since the user opened the confirmation.
          const expected = req.headers.get("if-match");
          if (
            expected !== null &&
            (!before ||
              expected !==
                `"${portalContext(secret, { member: before.user, device: before.session })}"`)
          )
            return rejected(412, "version_conflict");
          if (before) await lockOwner(tx, before.user.id);
          const result = await logout(tx, service, req.headers, before?.session);
          await forgetPreviousSteps(tx, req.headers);
          return result;
        });
      case "POST /api/v1/interaction":
        return interact(identity, req, async (providerReq, input, loginUserId) => {
          const ctx = authorization.getStore();
          if (!ctx) return new Response(null, { status: 403 });
          const session = await auth.api.getSession({ headers: req.headers });
          if (ctx.nativeChallenge && !ctx.snapshot) return new Response(null, { status: 403 });
          if (input.action === "consent" || (input.action === "totp" && !ctx.nativeChallenge)) {
            if (!session) return new Response(null, { status: 403 });
            const allowed =
              input.action === "consent"
                ? await resume(db, session.user.id, session.session.id, input.accept)
                : await proveStepUp(db, secret, session.user.id, session.session.id, input.code);
            if (!allowed) return new Response(null, { status: 403 });
          }
          if (input.action !== "login" && !ctx.nativeChallenge) return next.POST(providerReq);
          return providerWrite(db, async ({ tx }) => {
            const binding = await loginBinding(tx, ctx.id, session?.session.id);
            if (!binding || (ctx.nativeChallenge && session && !binding.switchFrom))
              return new Response(null, { status: 403 });
            ctx.switchFrom = binding.switchFrom;
            if (input.action === "login") {
              // Serialize credential reads with resets. Recheck the original
              // identity after the wait in case its email changed or moved.
              if (!loginUserId) throw new Error("Missing login subject");
              await lockOwner(tx, loginUserId);
              if ((await findIdentity(tx, input.email))?.id !== loginUserId)
                return Response.json({ code: "INVALID_EMAIL_OR_PASSWORD" }, { status: 401 });
            }
            // Resolve and lock before Better Auth touches the factor or counts
            // failures. Invalid native codes never reach the session-create hook.
            let window: Awaited<ReturnType<typeof factorWindow>>;
            if (ctx.nativeChallenge && ctx.snapshot) {
              const { userId, version } = ctx.snapshot;
              if (version !== (await loginVersion(tx, userId, signedFields(ctx.params).client_id)))
                return new Response(null, { status: 403 });
              window = await factorWindow(tx, userId);
              if (!window) return new Response(null, { status: 403 });
              if (window.limited) return new Response(null, { status: 429 });
            }
            const scoped = configureIdentity(tx, settings);
            const result = await toNextJsHandler(scoped).POST(providerReq);
            if (window && !ctx.denied && !result.ok && result.status < 500) {
              const reason = await result
                .clone()
                .json()
                .catch(() => null);
              if (reason?.code === "INVALID_CODE")
                ctx.throttled = (await recordFailure(tx, window)) === "limited";
            }
            if (
              result.ok &&
              ctx.snapshot &&
              !ctx.switchFrom &&
              (input.action === "login" || ctx.authenticatedFactor)
            ) {
              if (session) await logout(tx, scoped, req.headers, session.session);
              await forgetPreviousSteps(tx, req.headers, ctx.id);
            }
            return result;
          });
        });
      default:
        return new Response(null, { status: 404 });
    }
  }
  return {
    handle: (req: Request) =>
      connectionSettings.run(settings, () => health.observe(req, () => handle(req))),
    privateRequest: (headers: Headers) => isPrivate(settings, headers),
    catalog: settings.catalog,
    deliverMail: () => deliverMail(identity),
    auth,
    db,
    withdraw: withdraw.bind(null, db),
    changeEmail: changeEmail.bind(null, db, secret),
    enableClient: enableClient.bind(null, db),
    disableAccount: disableAccount.bind(null, db, secret),
    setMembership: setMembership.bind(null, db),
  };
}
