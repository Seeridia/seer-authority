import { createRemoteJWKSet, customFetch, jwtVerify } from "jose";
import { z } from "zod";
import { digest } from "../../provider/request";
import { domainEmail } from "../common";
import type { ExternalProvider } from "./index";
import { request, validIssuer } from "./transport";

export const googleIssuer = "https://accounts.google.com";
export const googleAuthorization = `${googleIssuer}/o/oauth2/v2/auth`;
const google = {
  issuer: googleIssuer,
  authorization_endpoint: googleAuthorization,
  token_endpoint: "https://oauth2.googleapis.com/token",
  jwks_uri: "https://www.googleapis.com/oauth2/v3/certs",
  token_endpoint_auth_methods_supported: ["client_secret_post"],
  id_token_signing_alg_values_supported: ["RS256"],
};
const methods = z.array(z.string());
const metadata = z.object({
  issuer: z.string(),
  authorization_endpoint: z.string(),
  token_endpoint: z.string(),
  jwks_uri: z.string(),
  token_endpoint_auth_methods_supported: methods.default(["client_secret_basic"]),
  id_token_signing_alg_values_supported: methods,
  authorization_response_iss_parameter_supported: z.boolean().optional(),
  response_types_supported: methods.optional(),
  code_challenge_methods_supported: methods.optional(),
});
const grant = z.object({ error: z.never().optional(), id_token: z.string().min(1).max(32768) });
const verifier = /^[a-zA-Z0-9._~-]{43,128}$/;

// Only the two fixed Google destinations use fetch. Discovered destinations
// go through the socket-level address checks in transport.ts.
async function googleRequest(endpoint: string, signal: AbortSignal, form?: URLSearchParams) {
  const response = await fetch(endpoint, {
    method: form ? "POST" : "GET",
    body: form,
    signal,
    headers: { accept: "application/json" },
    redirect: "error",
    cache: "no-store",
  });
  if (response.status !== 200) {
    await response.body?.cancel();
    throw new Error("Unexpected Google response");
  }
  return response;
}

async function discover(issuer: string, signal: AbortSignal) {
  if (issuer === googleIssuer) return metadata.parse(google);
  const endpoint = `${issuer.replace(/\/$/, "")}/.well-known/openid-configuration`;
  const data = metadata.parse(await (await request(endpoint, signal)).json());
  if (
    data.issuer !== issuer ||
    (data.response_types_supported && !data.response_types_supported.includes("code")) ||
    (data.code_challenge_methods_supported &&
      !data.code_challenge_methods_supported.includes("S256"))
  )
    throw new Error("Unsupported OIDC configuration");
  for (const value of [data.authorization_endpoint, data.token_endpoint, data.jwks_uri]) {
    if (!validIssuer(value) || new URL(value).origin !== new URL(issuer).origin)
      throw new Error("Invalid OIDC endpoint");
  }
  return data;
}

async function configure(issuer: string, signal: AbortSignal) {
  const data = await discover(issuer, signal);
  const auth = data.token_endpoint_auth_methods_supported;
  const algorithms = ["RS256", "ES256", "PS256"].filter((alg) =>
    data.id_token_signing_alg_values_supported.includes(alg),
  );
  if (
    !algorithms.length ||
    !auth.some((method) => method === "client_secret_basic" || method === "client_secret_post")
  )
    throw new Error("Unsupported OIDC configuration");
  const send = issuer === googleIssuer ? googleRequest : request;
  return {
    ...data,
    authorization_endpoint: new URL(data.authorization_endpoint).href,
    send,
    basic: auth.includes("client_secret_basic"),
    algorithms,
    keys: createRemoteJWKSet(new URL(data.jwks_uri), {
      timeoutDuration: 4000,
      [customFetch]: (url, options) => send(url, options.signal),
    }),
  };
}

const encode = (value: string) => new URLSearchParams({ v: value }).toString().slice(2);
type Configuration = Awaited<ReturnType<typeof configure>>;
const endpoints = new WeakMap<ExternalProvider, Configuration>();

export function oidcEndpoints(provider: ExternalProvider | undefined) {
  return provider && endpoints.get(provider);
}

export function oidcProvider(
  issuer: string,
  clientId: string,
  clientSecret: string,
  redirectURI: string,
): ExternalProvider {
  let loading: Promise<Configuration> | undefined;
  // Bind authorization and exchange to a single validated discovery document.
  // Failed discovery is never cached. jose handles key rotation independently.
  async function configuration(signal: AbortSignal) {
    const cached = endpoints.get(provider);
    if (cached) return cached;
    loading ??= configure(issuer, signal);
    try {
      const config = await loading;
      endpoints.set(provider, config);
      return config;
    } finally {
      loading = undefined;
    }
  }

  const provider: ExternalProvider = {
    async authorize(state, codeVerifier, nonce) {
      try {
        if (!state?.trim() || !nonce?.trim() || !verifier.test(codeVerifier)) throw new Error();
        const config = await configuration(AbortSignal.timeout(5000));
        const url = new URL(config.authorization_endpoint);
        url.search = new URLSearchParams({
          client_id: clientId,
          redirect_uri: redirectURI,
          response_type: "code",
          scope: "openid email",
          state,
          nonce,
          code_challenge_method: "S256",
          code_challenge: digest(codeVerifier),
        }).toString();
        return url;
      } catch {
        throw new Error("OIDC authorization failed");
      }
    },

    async identify(code, codeVerifier, nonce) {
      try {
        if (!code?.trim() || !nonce?.trim() || !verifier.test(codeVerifier)) throw new Error();
        const signal = AbortSignal.timeout(5000);
        const config = await configuration(signal);
        const form = new URLSearchParams({
          grant_type: "authorization_code",
          redirect_uri: redirectURI,
          code_verifier: codeVerifier,
          code,
        });
        let authorization: string | undefined;
        if (config.basic) {
          const credentials = `${encode(clientId)}:${encode(clientSecret)}`;
          authorization = `Basic ${Buffer.from(credentials).toString("base64")}`;
        } else {
          form.set("client_id", clientId);
          form.set("client_secret", clientSecret);
        }
        const response = await config.send(config.token_endpoint, signal, form, authorization);
        const { id_token } = grant.parse(await response.json());
        const { payload } = await jwtVerify(id_token, config.keys, {
          issuer: issuer === googleIssuer ? [issuer, "accounts.google.com"] : issuer,
          audience: clientId,
          algorithms: config.algorithms,
          requiredClaims: ["exp", "iat", "sub", "nonce"],
          maxTokenAge: 300,
        });
        if (
          payload.nonce !== nonce ||
          (payload.azp !== undefined && payload.azp !== clientId) ||
          (Array.isArray(payload.aud) && payload.aud.some((audience) => audience !== clientId)) ||
          typeof payload.sub !== "string" ||
          !/^[\x21-\x7e]{1,255}$/.test(payload.sub)
        )
          throw new Error();
        const email =
          payload.email_verified === true ? domainEmail.safeParse(payload.email) : undefined;
        return email?.success ? { id: payload.sub, email: email.data } : { id: payload.sub };
      } catch {
        throw new Error("OIDC authentication failed");
      }
    },
  };
  return provider;
}
