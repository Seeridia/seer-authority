import { z } from "zod";
import { callback } from "../admin/catalog";
import { readBody } from "../body";
import { isPlaceholderEmail } from "../identity/address";

const metadataKeys = [
  "issuer",
  "scopes_supported",
  "authorization_endpoint",
  "token_endpoint",
  "jwks_uri",
  "response_types_supported",
  "response_modes_supported",
  "grant_types_supported",
  "code_challenge_methods_supported",
  "authorization_response_iss_parameter_supported",
] as const;
const oidcKeys = [
  "userinfo_endpoint",
  "subject_types_supported",
  "acr_values_supported",
  "id_token_signing_alg_values_supported",
  "request_parameter_supported",
  "request_uri_parameter_supported",
  "backchannel_logout_supported",
  "backchannel_logout_session_supported",
  "claims_supported",
] as const;

// Project a positive list from the provider. Its default metadata also
// advertises endpoints and request modes that this deployment never mounts.
export async function discovery(response: Response, oidc: boolean) {
  if (!response.ok) return response;
  const raw = await response.json();
  const keys = oidc ? [...metadataKeys, ...oidcKeys] : metadataKeys;
  return Response.json({
    ...Object.fromEntries(keys.map((field) => [field, raw[field]])),
    token_endpoint_auth_methods_supported: ["client_secret_basic"],
    ...(oidc && {
      claims_parameter_supported: false,
      prompt_values_supported: ["login", "consent", "none", "select_account"],
    }),
  });
}

const exchangeForm = z.strictObject({
  grant_type: z.literal("authorization_code"),
  code: z.string().min(1).max(1024),
  redirect_uri: callback,
  code_verifier: z.string().regex(/^[a-zA-Z0-9._~-]{43,128}$/),
});
const privateHeaders = { "cache-control": "private, no-store", pragma: "no-cache" };
const invalid = () =>
  Response.json({ error: "invalid_request" }, { status: 400, headers: privateHeaders });

export async function exchangeCode(
  req: Request,
  issuer: string,
  exchange: (req: Request) => Promise<Response>,
) {
  const basic = req.headers.get("authorization");
  if (!basic || !/^Basic [a-z0-9+/]{1,2048}={0,2}$/i.test(basic)) {
    return Response.json(
      { error: "invalid_client" },
      {
        status: 401,
        headers: {
          ...privateHeaders,
          "www-authenticate": 'Basic realm="oauth2"',
        },
      },
    );
  }
  if (
    req.headers.get("content-type")?.split(";")[0]?.trim() !==
      "application/x-www-form-urlencoded" ||
    new URL(req.url).search
  )
    return invalid();
  const value = await readBody(req, 4096);
  if (!value) return invalid();
  const params = new URLSearchParams(value);
  if (
    params.size !== new Set(params.keys()).size ||
    !exchangeForm.safeParse(Object.fromEntries(params)).success
  )
    return invalid();
  const result = await exchange(
    new Request(`${issuer}/oauth2/token`, {
      method: "POST",
      headers: { authorization: basic },
      body: params,
    }),
  );
  return privateResponse(result);
}

export function privateResponse(response: Response) {
  const headers = new Headers(response.headers);
  for (const [key, value] of Object.entries(privateHeaders)) headers.set(key, value);
  return new Response(response.body, { status: response.status, headers });
}

// Better Auth applies standard UserInfo claims before the extension hook and
// ignores undefined overrides. Omit the pair together at the HTTP boundary.
export async function userInfoResponse(response: Response) {
  if (!response.ok) return privateResponse(response);
  const claims = await response.json();
  if (
    typeof claims.email !== "string" ||
    isPlaceholderEmail(claims.email) ||
    claims.email_verified !== true
  ) {
    delete claims.email;
    delete claims.email_verified;
  }
  const headers = new Headers(response.headers);
  headers.delete("content-length");
  return privateResponse(Response.json(claims, { headers }));
}
