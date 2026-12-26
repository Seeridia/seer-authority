import { sql } from "drizzle-orm";
import { oauthClient } from "../db/auth-schema";
import { clientPolicy, serviceBinding } from "../db/schema";

export const clientFields = {
  id: oauthClient.clientId,
  name: oauthClient.name,
  redirectUris: oauthClient.redirectUris,
  scopes: oauthClient.scopes,
  application: clientPolicy.application,
  environment: clientPolicy.environment,
  listed: clientPolicy.listed,
  registration: clientPolicy.registration,
  enabled: clientPolicy.enabled,
  version: clientPolicy.revision,
  private: clientPolicy.requiresPrivate,
  purpose: clientPolicy.purpose,
  group: clientPolicy.requiredGroup,
  delivery: clientPolicy.delivery,
};
export const protocolFields = {
  pkce: oauthClient.requirePKCE,
  method: oauthClient.tokenEndpointAuthMethod,
  type: oauthClient.applicationType,
  grantTypes: oauthClient.grantTypes,
  responseTypes: oauthClient.responseTypes,
  skipConsent: oauthClient.skipConsent,
  endSession: oauthClient.enableEndSession,
  binding: sql<boolean>`exists(select 1 from ${serviceBinding} s
    where s.client_id=${clientPolicy.clientId} and not s.disabled and s.expires_at>now())`,
  credential: sql<boolean>`length(coalesce(${oauthClient.clientSecret},'')) > 0`,
};

// Pending rotation keeps the previously issued pair live. An unconfirmed
// initial hand-off has no credential and cannot be activated.
export function validProtocol(row: {
  binding: boolean;
  purpose: string | null;
  delivery: string | null;
  enabled: boolean | null;
  pkce: boolean | null;
  method: string | null;
  type: string | null;
  grantTypes: string[] | null;
  responseTypes: string[] | null;
  skipConsent: boolean | null;
  endSession: boolean | null;
  credential: boolean;
}) {
  return (
    (row.delivery === "ready" || (row.delivery === "pending" && row.enabled === true)) &&
    (row.purpose === "reader" || row.binding) &&
    row.credential &&
    row.pkce &&
    row.type === "web" &&
    row.endSession &&
    row.method === "client_secret_basic" &&
    row.skipConsent === false &&
    row.grantTypes?.length === 1 &&
    row.grantTypes[0] === "authorization_code" &&
    row.responseTypes?.length === 1 &&
    row.responseTypes[0] === "code"
  );
}
