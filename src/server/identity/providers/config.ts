import { z } from "zod";
import { digest } from "../../provider/request";
import { type GithubProvider, githubFromEnv } from "../github";
import { type Connection, connections } from "./index";
import { googleIssuer, oidcProvider } from "./oidc";
import { validIssuer } from "./transport";

// Keep the reserved identity paths in sync with the standalone gateway.
const reserved = new Set([
  "passkey",
  "password",
  "credential",
  "email",
  "factor",
  "connections",
  "sign-in",
  "sign-up",
  "clear-preference",
  "complete-login",
  "change-password",
  "inspect-email",
  "change-email",
  "cancel-change",
  "confirm-change",
  "forgot-password",
  "reset-password",
  "verify-email",
]);
const entry = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
  adapter: z.enum(["github", "google", "oidc", "qq"]),
  credentials: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
  label: z
    .string()
    .trim()
    .min(1)
    .max(64)
    .regex(/^[^\p{Cc}\p{Cf}]+$/u)
    .optional(),
  issuer: z.string().max(2048).optional(),
});
type Entry = z.infer<typeof entry> & { invalid?: boolean };
const builtins = { github: "GitHub", google: "Google", qq: "QQ" };
const identity = z.object({ id: entry.shape.id });

export function providerConfigs(env: NodeJS.ProcessEnv): Entry[] {
  let raw: unknown;
  try {
    raw = JSON.parse(env.SEER_CONNECTIONS ?? "[]");
  } catch {
    // JSON errors may quote inline credentials.
    throw new Error("Invalid SEER_CONNECTIONS configuration");
  }
  if (!Array.isArray(raw)) throw new Error("Invalid SEER_CONNECTIONS configuration");
  const configs: Entry[] = [];
  const prefixes = new Map<string, Entry>();
  for (const item of raw) {
    const key = identity.safeParse(item);
    if (!key.success || reserved.has(key.data.id)) continue;
    const { id } = key.data;
    const adapter = id === "github" || id === "google" || id === "qq" ? id : "oidc";
    const parsed = entry.safeParse(item);
    if (
      !parsed.success ||
      parsed.data.adapter !== adapter ||
      (adapter !== "oidc" && parsed.data.issuer !== undefined) ||
      (["GOOGLE", "GITHUB", "QQ"].includes(parsed.data.credentials) &&
        parsed.data.credentials !== adapter.toUpperCase())
    ) {
      configs.push({ id, adapter, credentials: "", invalid: true });
      continue;
    }
    const config: Entry = parsed.data;
    const previous = prefixes.get(config.credentials);
    if (previous) {
      previous.invalid = true;
      config.invalid = true;
    }
    prefixes.set(config.credentials, config);
    configs.push(config);
  }
  for (const id of ["github", "google"] as const) {
    const credentials = id.toUpperCase();
    if (
      !configs.some((c) => c.id === id) &&
      (env[`${credentials}_CLIENT_ID`] || env[`${credentials}_CLIENT_SECRET`])
    )
      configs.push({ id, adapter: id, credentials });
  }
  return configs;
}

export function providerSettings(env: NodeJS.ProcessEnv, origin: string) {
  let github: GithubProvider | undefined;
  const entries = providerConfigs(env).map((config): Connection => {
    const { id, adapter, credentials } = config;
    const label = config.label ?? (adapter === "oidc" ? id : builtins[adapter]);
    if (config.invalid)
      return { id, label, adapter, providerId: "", revision: digest(id), status: "invalid" };
    const clientId = env[`${credentials}_CLIENT_ID`]?.trim();
    const clientSecret = env[`${credentials}_CLIENT_SECRET`]?.trim();
    const issuer = adapter === "google" ? googleIssuer : config.issuer;
    const providerId =
      adapter === "github"
        ? "github"
        : adapter === "qq"
          ? `qq:${digest(clientId ?? "")}`
          : `oidc:${digest(issuer ?? "")}`;
    const revision = digest(
      JSON.stringify([id, adapter, providerId, origin, clientId, clientSecret]),
    );
    const base = { id, label, adapter, providerId, revision };
    if (adapter === "qq") return { ...base, status: "reserved" };
    if (adapter === "oidc" && (!issuer || !validIssuer(issuer) || issuer === googleIssuer))
      return { ...base, status: "invalid" };
    if (!clientId || !clientSecret) return { ...base, status: "incomplete" };
    if (!origin.startsWith("https://") || URL.parse(origin)?.origin !== origin)
      throw new Error("Expected a canonical HTTPS origin");
    if (adapter === "github") {
      github = githubFromEnv(env, origin, credentials);
      return { ...base, status: "ready", provider: github };
    }
    if (!issuer) return { ...base, status: "invalid" };
    const redirectURI = `${origin}/api/v1/identity/${id}/callback`;
    return {
      ...base,
      status: "ready",
      provider: oidcProvider(issuer, clientId, clientSecret, redirectURI),
    };
  });
  const list = connections({ connections: entries });
  return {
    connections: list,
    github: list.some((c) => c.id === "github" && c.status === "ready") ? github : undefined,
  };
}
