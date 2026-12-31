import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { privateRequired } from "../access/rules";
import { type Catalog, callback, registeredPolicy } from "../admin/catalog";
import { clientFields, protocolFields, validProtocol } from "../admin/client-record";
import type { Database } from "../db";
import { oauthClient } from "../db/auth-schema";
import { clientPolicy } from "../db/schema";

export function digest(value: string) {
  return createHash("sha256").update(value).digest("base64url");
}

const authorization = z.object({
  response_type: z.literal("code"),
  client_id: z.string().min(1).max(128),
  redirect_uri: callback,
  state: z.string().min(1).max(512),
  nonce: z.string().min(1).max(256),
  scope: z.string().min(1).max(128),
  code_challenge: z.string().regex(/^[\w-]{43}$/),
  code_challenge_method: z.literal("S256"),
  prompt: z.enum(["login", "consent", "none"]).optional(),
});

export type Authorization = z.infer<typeof authorization>;
export const parseStored = (value: unknown) => authorization.parse(value);

export function signedFields(params: URLSearchParams) {
  return authorization.parse(Object.fromEntries(params));
}

// A prompt may legitimately disappear after login or consent. It never
// substitutes for a client, redirect, nonce, scope, state or PKCE binding.
export function fingerprint(fields: Authorization) {
  return digest(
    JSON.stringify([
      fields.client_id,
      fields.redirect_uri,
      fields.state,
      fields.nonce,
      fields.scope,
      fields.code_challenge,
      fields.code_challenge_method,
      fields.response_type,
    ]),
  );
}

export async function validateRequest(
  db: Database,
  params: URLSearchParams,
  privateNetwork = false,
  apps: Catalog = {},
) {
  if (params.size !== new Set(params.keys()).size) return;
  const parsed = authorization.strict().safeParse(Object.fromEntries(params));
  if (!parsed.success) return;
  const query = parsed.data;
  const scopes = query.scope.split(" ");
  if (!scopes.includes("openid") || new Set(scopes).size !== scopes.length) return;
  const redirect = new URL(query.redirect_uri);
  const app = await registeredClient(db, query.client_id, privateNetwork, apps);
  if (
    !app?.name ||
    app.redirectUris[0] !== query.redirect_uri ||
    !scopes.every((s) => app.scopes?.includes(s))
  )
    return;
  return {
    query,
    name: app.name,
    iconPixels: app.iconPixels,
    purpose: app.purpose,
    host: redirect.host,
  };
}

export async function registeredClient(
  db: Database,
  clientId: string,
  privateNetwork = false,
  apps: Catalog = {},
) {
  const [app] = await db
    .select({
      ...clientFields,
      ...protocolFields,
      iconPixels: clientPolicy.iconPixels,
      disabled: oauthClient.disabled,
    })
    .from(oauthClient)
    .innerJoin(clientPolicy, eq(clientPolicy.clientId, oauthClient.clientId))
    .where(eq(oauthClient.clientId, clientId));
  if (
    !app?.name ||
    !app.enabled ||
    app.disabled !== false ||
    !validProtocol(app) ||
    (app.private && !privateNetwork) ||
    !registeredPolicy(apps, app)
  )
    return;
  if (!privateNetwork && (await privateRequired(db, clientId))) return;
  return app;
}
