import { createHmac } from "node:crypto";
import * as oidc from "openid-client";
import { z } from "zod";

export type ClientOptions = {
  origin: string;
  issuer: string;
  frameOrigin?: string;
  clientId: string;
  clientSecret: string;
  serviceOrigin: string;
  serviceKey: string;
  transport?: oidc.CustomFetch;
};

export const methods = z.enum(["seer", "switch", "password", "github", "passkey"]);
export type Method = z.infer<typeof methods>;
export type Profile = { key: string; name: string; username: string | null };
export type Viewer = { profile: Profile; issuer: string; subject: string };
export type Session = { accessId: string; expires: number; viewer: Viewer };
const admission = z.strictObject({
  accessId: z.string().regex(/^acc_[\w-]{8,96}$/),
  expiresAt: z.iso.datetime({ offset: true }),
  maxAgeSeconds: z.int().min(0).max(60),
});

function secureOrigin(value: string) {
  const url = new URL(value);
  if (url.protocol !== "https:" || url.origin !== value)
    throw new Error("Expected an HTTPS origin");
  return value;
}

export async function connect(options: ClientOptions) {
  const { origin, issuer, clientId, clientSecret, serviceOrigin, serviceKey, transport } = options;
  const provider = new URL(issuer);
  if (
    issuer !== `${secureOrigin(provider.origin)}/api/auth` ||
    new Set([secureOrigin(origin), provider.origin, secureOrigin(serviceOrigin)]).size !== 3 ||
    !clientId ||
    !clientSecret ||
    !serviceKey
  )
    throw new Error("Invalid SEER client configuration");
  const frame = options.frameOrigin && secureOrigin(options.frameOrigin);
  if (
    frame &&
    ([origin, provider.origin, serviceOrigin].some(
      (url) => new URL(url).hostname === new URL(frame).hostname,
    ) ||
      /[*,;]/.test(frame))
  )
    throw new Error("Expected a separate frame origin");
  const callback = `${origin}/callback`;
  const config = await oidc.discovery(
    provider,
    clientId,
    { id_token_signed_response_alg: "RS256" },
    oidc.ClientSecretBasic(clientSecret),
    {
      execute: [oidc.enableNonRepudiationChecks],
      [oidc.customFetch]: transport,
      timeout: 5,
    },
  );
  const metadata = config.serverMetadata();
  if (
    metadata.issuer !== issuer ||
    metadata.authorization_endpoint !== `${issuer}/oauth2/authorize` ||
    metadata.token_endpoint !== `${issuer}/oauth2/token` ||
    metadata.userinfo_endpoint !== `${issuer}/oauth2/userinfo` ||
    metadata.jwks_uri !== `${issuer}/jwks` ||
    !metadata.id_token_signing_alg_values_supported?.includes("RS256") ||
    !metadata.code_challenge_methods_supported?.includes("S256") ||
    !metadata.token_endpoint_auth_methods_supported?.includes("client_secret_basic")
  )
    throw new Error("Unexpected SEER metadata");

  async function access(action: "exchange" | "check" | "release", payload: object) {
    const url = `${serviceOrigin}/internal/v1/access/${action}`;
    const init = {
      method: "POST",
      headers: { authorization: `Bearer ${serviceKey}`, "content-type": "application/json" },
      body: JSON.stringify(payload),
      redirect: "manual" as const,
      signal: AbortSignal.timeout(5000),
    };
    return transport ? transport(url, init) : fetch(url, init);
  }

  async function begin(method: Method, embedded = false) {
    const checks = {
      pkceCodeVerifier: oidc.randomPKCECodeVerifier(),
      expectedState: oidc.randomState(),
      expectedNonce: oidc.randomNonce(),
      idTokenExpected: true,
    };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: callback,
      scope: "openid profile",
      state: checks.expectedState,
      nonce: checks.expectedNonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(checks.pkceCodeVerifier),
      code_challenge_method: "S256",
    });
    if (embedded) {
      if (!frame || !["seer", "switch"].includes(method))
        throw new Error("Unsupported embedded login");
      return { url: `${frame}/api/v1/frame${url.search}`, checks };
    }
    if (method === "switch") url.searchParams.set("prompt", "select_account");
    if (method === "password") url.searchParams.set("prompt", "login");
    if (method === "github" || method === "passkey") url.searchParams.set("seer_method", method);
    return { url: url.href, checks };
  }

  async function redeem(url: URL, checks: Awaited<ReturnType<typeof begin>>["checks"]) {
    const params = url.searchParams;
    if (
      url.origin + url.pathname !== callback ||
      url.username ||
      url.password ||
      url.hash ||
      params.size !== new Set(params.keys()).size ||
      params.get("state") !== checks.expectedState ||
      params.get("iss") !== issuer ||
      params.has("code") === params.has("error")
    )
      throw new Error("Invalid callback");
    if (params.get("error") === "access_denied") return "denied" as const;
    if (!params.get("code")) throw new Error("Authorization incomplete");
    const tokens = await oidc.authorizationCodeGrant(config, url, checks);
    const claims = tokens.claims();
    if (
      !tokens.id_token ||
      !claims ||
      claims.iss !== issuer ||
      claims.aud !== clientId ||
      (claims.azp !== undefined && claims.azp !== clientId) ||
      claims.nonce !== checks.expectedNonce ||
      typeof claims.sid !== "string" ||
      !claims.sid ||
      typeof claims.sub !== "string" ||
      !claims.sub
    )
      throw new Error("Invalid identity");
    const user = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
    if (user.sub !== claims.sub) throw new Error("Invalid profile");
    const username = typeof user.preferred_username === "string" ? user.preferred_username : null;
    const name = (typeof user.name === "string" && user.name.trim()) || username || "SEER 用户";
    // Partition local drafts without publishing the issuer's stable subject or the session handle.
    const key = createHmac("sha256", clientSecret)
      .update(JSON.stringify([issuer, claims.sub]))
      .digest("base64url");
    const response = await access("exchange", { idToken: tokens.id_token });
    if (response.status !== 201) throw new Error("Admission denied");
    const grant = admission.parse(await response.json());
    const expires = Date.parse(grant.expiresAt);
    if (expires <= Date.now()) throw new Error("Expired admission");
    return {
      accessId: grant.accessId,
      expires,
      viewer: { issuer, subject: claims.sub, profile: { name, username, key } },
    } satisfies Session;
  }

  async function check(session: Session) {
    if (session.expires <= Date.now()) return false;
    const response = await access("check", { accessId: session.accessId });
    if (response.status === 403) return false;
    if (response.status !== 200) throw new Error("Admission unavailable");
    const grant = admission.parse(await response.json());
    session.expires = Math.min(session.expires, Date.parse(grant.expiresAt));
    return grant.accessId === session.accessId && session.expires > Date.now();
  }

  async function release(session: Session) {
    // Local invalidation is final even if the private ingress is unreachable.
    await access("release", { accessId: session.accessId }).catch(() => undefined);
  }
  return { begin, redeem, check, release };
}
