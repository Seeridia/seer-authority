import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { eq } from "drizzle-orm";
import * as OTPAuth from "otpauth";
import { baseline } from "@/lib/policy";
import { application, published } from "@/server/access/rules";
import {
  approvedClient,
  catalog,
  callback as exactCallback,
  registrationHash,
} from "@/server/admin/catalog";
import type { createAuthority } from "@/server/authority";
import { oauthClient, user } from "@/server/db/auth-schema";
import {
  clientPolicy,
  directoryGroup,
  membership,
  principal,
  publishedAccess,
  serviceBinding,
} from "@/server/db/schema";
import { identityPlugins } from "@/server/identity/plugins";
import { digest } from "@/server/provider/request";

type Authority = ReturnType<typeof createAuthority>;

export function sessionCookie(headers: Headers) {
  return headers
    .getSetCookie()
    .map((line) => line.split(";")[0])
    .join("; ");
}

export async function registerUser(
  server: Authority,
  name: string,
  options: {
    unverified?: boolean;
    totp?: boolean;
    group?: string;
  } = {},
) {
  const email = `${name}@example.test`;
  const password = randomBytes(24).toString("base64url");
  const { response, headers } = await server.auth.api.signUpEmail({
    body: { name, email, password },
    returnHeaders: true,
  });
  const id = response.user.id;
  await server.db.insert(principal).values({ userId: id });
  if (options.group)
    await server.db.insert(membership).values({ userId: id, group: options.group });
  const cookie = sessionCookie(headers);
  if (!options.unverified) {
    await server.db.update(user).set({ emailVerified: true }).where(eq(user.id, id));
  }
  let totp: OTPAuth.TOTP | undefined;
  if (options.totp) {
    const result = await server.auth.api.enableTwoFactor({
      body: { password },
      headers: new Headers({ cookie }),
    });
    if (result.method !== "totp") throw new Error("Missing enrollment URI");
    const device = OTPAuth.URI.parse(result.totpURI);
    if (!(device instanceof OTPAuth.TOTP)) throw new Error("Expected a TOTP enrollment");
    totp = device;
    await server.auth.api.verifyTOTP({
      body: { code: totp.generate({ timestamp: Date.now() - 30_000 }) },
      headers: new Headers({ cookie }),
    });
  }
  return { id, name, email, password, cookie, totp };
}

// Only the isolated lab opts its clients into the legacy access policy.
export async function bindFixtureClient(server: Authority, clientId: string) {
  const [row] = await server.db
    .select()
    .from(clientPolicy)
    .where(eq(clientPolicy.clientId, clientId));
  if (!row) throw new Error("Missing fixture client");
  const app = application(row);
  const { book, version } = await published(server.db);
  const binding = book.apps.find((item) => item.clientId === clientId);
  if (binding) {
    if (!app.private || binding.privateNetwork) return;
    binding.privateNetwork = true;
  } else {
    book.apps.push({
      ...baseline(app),
      ...(app.managed ? { registeredGroup: true } : { fallback: true }),
    });
  }
  await server.db
    .insert(publishedAccess)
    .values({ version: version + 1, actor: "fixture", document: book });
}

export async function registerClient(
  server: Authority,
  owner: { id: string; cookie: string },
  purpose: "reader" | "admin",
  origin: string,
  backchannel?: string,
  options: { group?: string; groups?: boolean; callbackPath?: string } = {},
) {
  // This one-off, in-process registrar has no HTTP handler in the application.
  const registrar = betterAuth({
    ...server.auth.options,
    plugins: identityPlugins(`${server.auth.options.baseURL}/api/auth`, {
      clientPrivileges: ({ user, action }) => user?.id === owner.id && action === "create",
    }),
  });
  const path = options.callbackPath ?? "/callback";
  if (!path.startsWith("/") || new URL(origin).origin !== origin)
    throw new Error("Invalid fixture origin or path");
  const callback = exactCallback.parse(`${origin}${path}`);
  const scope = `openid profile email${options.groups ? " groups" : ""}`;
  const name = purpose === "reader" ? "Reader" : "Management";
  const group = purpose === "admin" ? (options.group ?? "community-managers") : null;
  if (!group && options.groups) throw new Error("Group scope requires an admin policy");
  const client = await registrar.api.adminCreateOAuthClient({
    headers: new Headers({ cookie: owner.cookie }),
    body: {
      client_name: name,
      scope,
      redirect_uris: [callback],
      application_type: "web",
      grant_types: ["authorization_code"],
      response_types: ["code"],
      token_endpoint_auth_method: "client_secret_basic",
      require_pkce: true,
      post_logout_redirect_uris: [`${origin}/`],
      enable_end_session: true,
      skip_consent: false,
      ...(backchannel && {
        backchannel_logout_uri: backchannel,
        backchannel_logout_session_required: true,
      }),
    },
  });
  if (!client.client_secret) throw new Error("Missing confidential client credentials");
  const application = `fixture-${randomBytes(8).toString("hex")}`;
  await server.db.insert(clientPolicy).values({
    clientId: client.client_id,
    enabled: true,
    purpose,
    requiredGroup: group,
    application,
    environment: "test",
    delivery: "ready",
    registration: registrationHash({
      id: client.client_id,
      application,
      environment: "test",
      redirectUris: [callback],
      scopes: scope.split(" "),
      purpose,
      group,
      private: false,
      listed: false,
    }),
  });
  await bindFixtureClient(server, client.client_id);
  const service = randomBytes(32).toString("base64url");
  await server.db.insert(serviceBinding).values({
    keyHash: digest(service),
    clientId: client.client_id,
    expiresAt: new Date(Date.now() + 3600000),
  });
  return {
    id: client.client_id,
    secret: client.client_secret,
    service,
    callback,
    origin,
    name,
    scope,
    purpose,
    group,
  };
}

export type Client = Awaited<ReturnType<typeof registerClient>>;
export type Person = Awaited<ReturnType<typeof registerUser>>;

// Browser rehearsals register only catalogued clients and pass through the
// same callback, private-ingress and group checks as the standalone release.
export async function deployLabClients(server: Authority, entries: Record<string, Client>) {
  const bindings = Object.entries(entries).map(([key, client]) => [
    key,
    server.catalog?.[key] ?? {
      name: key,
      callbacks: [client.callback],
      scopes: client.scope.split(" "),
      purpose: client.purpose,
      group: client.group,
      private: client.purpose === "admin",
      listed: true,
    },
  ]);
  const SEER_ALLOWED_CALLBACKS = JSON.stringify(Object.fromEntries(bindings));
  const policies = catalog(SEER_ALLOWED_CALLBACKS);
  for (const [application, client] of Object.entries(entries)) {
    const policy = approvedClient(
      policies,
      application,
      [client.callback],
      client.scope.split(" "),
    );
    if (!policy || policy.purpose !== client.purpose) throw new Error("Mismatched fixture policy");
    if (policy.group)
      await server.db
        .insert(directoryGroup)
        .values({ key: policy.group, name: policy.group })
        .onConflictDoNothing();
    const name = policy.name.charAt(0).toUpperCase() + policy.name.slice(1);
    await server.db.update(oauthClient).set({ name }).where(eq(oauthClient.clientId, client.id));
    await server.db
      .update(clientPolicy)
      .set({
        application,
        requiresPrivate: policy.private,
        requiredGroup: policy.group,
        listed: policy.listed,
        registration: null,
        delivery: "ready",
      })
      .where(eq(clientPolicy.clientId, client.id));
    await bindFixtureClient(server, client.id);
  }
  return { SEER_ALLOWED_CALLBACKS };
}

// Registered callback, state and S256, deliberately missing the OIDC nonce.
export function requestWithoutNonce(client: Client) {
  return new URLSearchParams({
    client_id: client.id,
    redirect_uri: client.callback,
    response_type: "code",
    scope: client.scope,
    state: randomBytes(32).toString("base64url"),
    code_challenge: randomBytes(32).toString("base64url"),
    code_challenge_method: "S256",
  });
}
