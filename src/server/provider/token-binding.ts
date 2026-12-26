import { randomBytes } from "node:crypto";
import { defineRequestState, tryGetCurrentAuthEndpointContext } from "@better-auth/core/context";
import { parseAccessTokenAuthorization } from "better-auth/oauth2";

// The provider calls the response hook before it generates the opaque token.
// Consent referenceId is shared across grants. Keep it and the provider's
// authorizationCodeId (needed for replay revocation) intact.
export const issuingTransaction = defineRequestState<string | undefined>(() => undefined);

export async function generateOpaqueAccessToken() {
  const id = await issuingTransaction.get();
  if (!id) throw new Error("Missing authorization transaction");
  return `${randomBytes(32).toString("base64url")}~${id}`;
}

// Only use this inside customUserInfoClaims. Better Auth has already verified
// the stored hash of the entire bearer token, including the transaction ID.
export function tokenTransaction() {
  const header = tryGetCurrentAuthEndpointContext()?.headers?.get("authorization");
  const bearer = parseAccessTokenAuthorization(header);
  if (bearer?.scheme !== "Bearer") return;
  return /^[\w-]{43}~([\w-]{24})$/.exec(bearer.token)?.[1];
}
