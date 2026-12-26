import assert from "node:assert/strict";
import * as oidc from "openid-client";
import type { Client } from "./fixtures";

type Handle = (request: Request) => Promise<Response>;

export async function relyingParty(issuer: string, client: Client, transport?: oidc.CustomFetch) {
  const config = await oidc.discovery(
    new URL(issuer),
    client.id,
    { id_token_signed_response_alg: "RS256" },
    oidc.ClientSecretBasic(client.secret),
    { execute: [oidc.enableNonRepudiationChecks], [oidc.customFetch]: transport, timeout: 5 },
  );
  const metadata = config.serverMetadata();
  if (
    metadata.issuer !== issuer ||
    metadata.authorization_endpoint !== `${issuer}/oauth2/authorize` ||
    metadata.token_endpoint !== `${issuer}/oauth2/token` ||
    metadata.userinfo_endpoint !== `${issuer}/oauth2/userinfo` ||
    metadata.jwks_uri !== `${issuer}/jwks` ||
    !metadata.id_token_signing_alg_values_supported?.includes("RS256")
  ) {
    throw new Error("Unexpected discovery metadata");
  }
  async function begin(prompt?: string) {
    const verifier = oidc.randomPKCECodeVerifier();
    const checks = {
      pkceCodeVerifier: verifier,
      expectedState: oidc.randomState(),
      expectedNonce: oidc.randomNonce(),
      idTokenExpected: true,
    };
    const url = oidc.buildAuthorizationUrl(config, {
      redirect_uri: client.callback,
      scope: client.scope,
      state: checks.expectedState,
      nonce: checks.expectedNonce,
      code_challenge: await oidc.calculatePKCECodeChallenge(verifier),
      code_challenge_method: "S256",
      ...(prompt ? { prompt } : {}),
    });
    return { url, checks };
  }
  async function redeem(callback: URL, checks: oidc.AuthorizationCodeGrantChecks) {
    assert.equal(callback.origin + callback.pathname, client.callback);
    const tokens = await oidc.authorizationCodeGrant(config, callback, checks);
    const claims = tokens.claims();
    if (
      !claims ||
      !tokens.id_token ||
      typeof claims.sid !== "string" ||
      !claims.sid ||
      !claims.sub ||
      claims.aud !== client.id ||
      (claims.azp !== undefined && claims.azp !== client.id)
    )
      throw new Error("Missing identity");
    const profile = await oidc.fetchUserInfo(config, tokens.access_token, claims.sub);
    if (!profile.email || profile.email_verified !== true || profile.sub !== claims.sub)
      throw new Error("Missing verified profile");
    return { claims, profile, tokens };
  }
  return { config, begin, redeem };
}

export function agent(origin: string, handle: Handle) {
  const jar = new Map<string, string>();
  async function request(path: URL | string, body?: object) {
    const url = new URL(path, origin);
    assert.equal(url.origin, origin);
    const cookie = [...jar].map(([key, value]) => `${key}=${value}`).join("; ");
    const req = new Request(
      url,
      body
        ? {
            method: "POST",
            headers: { cookie, origin, "content-type": "application/json" },
            body: JSON.stringify(body),
          }
        : { headers: { cookie, accept: "text/html" } },
    );
    const response = await handle(req);
    for (const header of response.headers.getSetCookie()) {
      const pair = header.split(";")[0] ?? "";
      const key = pair.slice(0, pair.indexOf("="));
      if (header.includes("Max-Age=0")) jar.delete(key);
      else jar.set(key, pair.slice(pair.indexOf("=") + 1));
    }
    return response;
  }
  async function visit(url: URL) {
    const response = await request(url);
    assert.ok(
      [302, 303, 307].includes(response.status),
      `Expected redirect, got ${response.status}`,
    );
    return new URL(response.headers.get("location") ?? "", origin);
  }
  async function submit(step: URL, input: object) {
    const response = await request("/api/v1/interaction", {
      flow: step.searchParams.get("flow"),
      ...input,
    });
    const body = await response.json();
    assert.equal(response.status, 200, `interaction ${response.status} ${body.code}`);
    return new URL(body.location, origin);
  }
  return { request, jar, visit, submit };
}

export function inProcess(handle: Handle): oidc.CustomFetch {
  return (url, init) =>
    handle(
      new Request(url, {
        ...init,
        body: init.body instanceof Uint8Array ? new Uint8Array(init.body) : init.body,
      }),
    );
}
