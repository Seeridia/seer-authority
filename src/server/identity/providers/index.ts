import { z } from "zod";
import type { Settings } from "../../authority";
import { digest } from "../../provider/request";
import { secretToken } from "../common";
import { googleAuthorization, oidcEndpoints } from "./oidc";

export type ExternalProvider = {
  authorize(state: string, verifier: string, nonce: string): Promise<URL>;
  identify(
    code: string,
    verifier: string,
    nonce: string,
  ): Promise<{
    id: string;
    login?: string;
    email?: string;
  }>;
};

export type Connection = {
  id: string;
  label: string;
  adapter: "github" | "google" | "oidc" | "qq";
  providerId: string;
  revision: string;
  provider?: ExternalProvider;
  status: "ready" | "incomplete" | "reserved" | "invalid";
};

export function connections(settings: Pick<Settings, "connections" | "github">): Connection[] {
  const list = [...(settings.connections ?? [])];
  if (settings.github && !list.some((entry) => entry.id === "github")) {
    list.unshift({
      id: "github",
      label: "GitHub",
      adapter: "github",
      providerId: "github",
      revision: digest("github"),
      provider: settings.github,
      status: "ready",
    });
  }
  // Two aliases of one upstream subject must never serve as independent
  // verification methods. Apply this to injected Settings as well as env.
  const ids = new Map<string, Connection>();
  const providers = new Map<string, string>();
  const conflicts = new Set<string>();
  for (const entry of list) {
    if (ids.has(entry.id)) conflicts.add(entry.id);
    else ids.set(entry.id, entry);
    if (entry.status === "invalid" || entry.status === "reserved") continue;
    const previous = providers.get(entry.providerId);
    if (previous) {
      conflicts.add(previous);
      conflicts.add(entry.id);
    }
    providers.set(entry.providerId, entry.id);
  }
  return Array.from(ids.values(), (entry) =>
    conflicts.has(entry.id) ? { ...entry, status: "invalid", provider: undefined } : entry,
  );
}

const githubResponse = z.strictObject({
  iss: z.literal("https://github.com/login/oauth"),
  state: secretToken,
});
const failure = {
  error: z.string().max(128),
  error_description: z.string().max(1024).optional(),
  error_uri: z.string().max(2048).optional(),
};
const githubCallback = z.union([
  githubResponse.extend({ code: z.string().trim().min(1).max(512) }),
  githubResponse.extend(failure),
]);
const oidcResponse = z.strictObject({
  state: secretToken,
  iss: z.string().max(2048).optional(),
  session_state: z.string().max(512).optional(),
});
const oidcSuccess = oidcResponse.extend({ code: z.string().trim().min(1).max(2048) });
const googleSuccess = oidcSuccess.extend({
  scope: z.string().max(2048).optional(),
  authuser: z.string().max(64).optional(),
  prompt: z.string().max(128).optional(),
  hd: z.string().max(255).optional(),
});
const oidcError = oidcResponse.extend(failure);

export function validateCallback(
  connection: Connection,
  params: URLSearchParams,
): { state: string; code?: string; error?: string } | undefined {
  if (connection.adapter === "qq" || params.size !== new Set(params.keys()).size) return;
  const schema =
    connection.adapter === "github"
      ? githubCallback
      : params.has("error")
        ? oidcError
        : connection.adapter === "google"
          ? googleSuccess
          : oidcSuccess;
  const result = schema.safeParse(Object.fromEntries(params));
  if (!result.success) return;
  const { data } = result;
  if (
    connection.adapter === "oidc" &&
    !data.iss &&
    oidcEndpoints(connection.provider)?.authorization_response_iss_parameter_supported
  )
    return;
  if (
    connection.adapter !== "github" &&
    data.iss !== undefined &&
    connection.providerId !== `oidc:${digest(data.iss)}`
  )
    return;
  return "code" in data
    ? { state: data.state, code: data.code }
    : { state: data.state, error: data.error };
}

export function validAuthorization(connection: Connection, url: URL): boolean {
  if (url.username || url.password || url.href.includes("#") || url.protocol !== "https:")
    return false;
  const endpoint = url.origin + url.pathname;
  if (connection.adapter === "github")
    return endpoint === "https://github.com/login/oauth/authorize";
  if (connection.adapter === "google") return endpoint === googleAuthorization;
  return (
    connection.adapter === "oidc" &&
    endpoint === oidcEndpoints(connection.provider)?.authorization_endpoint
  );
}
