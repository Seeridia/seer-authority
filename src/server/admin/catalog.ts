import { createHash } from "node:crypto";
import { z } from "zod";

import { appKey, exactCallback } from "./client-input";
export const callback = z.string().refine(exactCallback);
export const catalogApp = z.string().regex(appKey);
export const groupKey = z.string().regex(/^[a-z][a-z0-9-]{1,62}$/);
const name = z
  .string()
  .trim()
  .min(1)
  .max(60)
  .regex(/^[^\p{C}]+$/u);
export const scope = z.enum(["openid", "profile", "email", "groups"]);
const scopes = z
  .array(scope)
  .min(1)
  .max(4)
  .refine((values) => values.includes("openid") && new Set(values).size === values.length);
const callbacks = z
  .array(callback)
  .min(1)
  .max(8)
  .refine((a) => new Set(a).size === a.length);
const policy = z
  .strictObject({
    purpose: z.enum(["reader", "admin"]),
    group: groupKey.nullable(),
    private: z.boolean(),
    listed: z.boolean(),
  })
  .refine((value) => (value.purpose === "admin") === (value.group !== null));
export type ClientPolicy = z.infer<typeof policy>;
const entryPath = z
  .string()
  .max(512)
  .regex(/^\/[a-zA-Z0-9._~/-]*$/)
  .refine((path) => !path.includes("//") && !path.split("/").some((s) => s === "." || s === ".."));
const preset = policy
  .safeExtend({ name, callbacks, scopes, entryPath: entryPath.optional() })
  .refine((row) => row.purpose === "admin" || !row.scopes.includes("groups"));
export type Catalog = Record<string, z.infer<typeof preset>>;

export function restrictedRegistration() {
  const mode = process.env.SEER_REGISTRATION_MODE;
  if (!mode) return false;
  if (mode !== "restricted") throw new Error("Unknown registration mode");
  return true;
}

// Only the private console may register an ordinary application outside a
// restricted manifest. Its fixed policy is also checked when reading approvals.
export const registrationLimits = {
  environment: "production",
  policy: { purpose: "reader", group: null, private: false, listed: true },
} as const satisfies { environment: string; policy: ClientPolicy };

// Login hooks and the credential job run without a request's settings.
export function restrictedCatalog() {
  return restrictedRegistration() ? catalog(process.env.SEER_ALLOWED_CALLBACKS) : undefined;
}

// Optional deployment manifests reserve their keys and callbacks. The short
// array form describes an ordinary lab client. No key implies a privilege.
export function catalog(override?: string): Catalog {
  const restricted = restrictedRegistration();
  if (!override) {
    if (restricted) throw new Error("Missing registration manifest");
    return {};
  }
  const input = z.record(catalogApp, z.union([callbacks, preset])).parse(JSON.parse(override));
  if (restricted && (!Object.keys(input).length || Object.values(input).some(Array.isArray)))
    throw new Error("Restricted registration requires a complete manifest");
  const seen = new Set<string>();
  const rows: Catalog = {};
  for (const [key, value] of Object.entries(input)) {
    const row: Catalog[string] = Array.isArray(value)
      ? {
          name: key,
          callbacks: value,
          purpose: "reader",
          group: null,
          private: false,
          listed: true,
          scopes: ["openid", "profile", "email"],
        }
      : value;
    for (const uri of row.callbacks) {
      if (seen.has(uri)) throw new Error("Callback shared by distinct clients");
      seen.add(uri);
    }
    rows[key] = row;
  }
  return rows;
}

export function approvedClient(
  apps: Catalog,
  application: string,
  uris: string[],
  requested: string[],
) {
  if (!Object.hasOwn(apps, application)) return;
  const rule = apps[application];
  if (
    !rule ||
    uris.length !== 1 ||
    !uris[0] ||
    !rule.callbacks.includes(uris[0]) ||
    requested.length !== rule.scopes.length ||
    new Set(requested).size !== requested.length ||
    !requested.every((s) => (rule.scopes as string[]).includes(s))
  )
    return;
  return rule;
}

export const createClient = z.strictObject({
  application: catalogApp,
  environment: catalogApp.default("production"),
  name,
  redirectUris: z.tuple([callback]),
  scopes: scopes.default(["openid"]),
  policy: policy.optional(),
});

export const updateClient = createClient
  .omit({ application: true, environment: true })
  .extend({ enabled: z.boolean(), scopes })
  .partial()
  .refine((o) => Object.keys(o).length > 0);

type Registration = {
  id: string;
  application: string;
  environment: string;
  redirectUris: string[];
  scopes: string[];
} & ClientPolicy;

// Pin the admin decision across the provider and policy tables. A change to
// either side alone must not silently approve a different client or policy.
export function registrationHash(row: Registration) {
  return createHash("sha256")
    .update(
      JSON.stringify([
        row.id,
        row.application,
        row.environment,
        row.redirectUris,
        [...row.scopes].sort(),
        row.purpose,
        row.group,
        row.private,
        row.listed,
      ]),
    )
    .digest("hex");
}

type StoredClient = {
  id: string;
  application: string | null;
  environment: string | null;
  redirectUris: string[];
  scopes: string[] | null;
  purpose: string | null;
  group: string | null;
  private: boolean | null;
  listed: boolean | null;
  registration: string | null;
};
export function registeredPolicy(
  apps: Catalog,
  row: StoredClient,
): (ClientPolicy & { entryPath?: string }) | undefined {
  const { application, environment, redirectUris, scopes: allowed, registration } = row;
  const restricted = restrictedRegistration();
  if (
    !application ||
    !environment ||
    (restricted && (environment !== registrationLimits.environment || !Object.keys(apps).length)) ||
    !allowed ||
    !catalogApp.safeParse(application).success ||
    !catalogApp.safeParse(environment).success ||
    !scopes.safeParse(allowed).success ||
    redirectUris.length !== 1 ||
    !callback.safeParse(redirectUris[0]).success
  )
    return;
  const parsed = policy.safeParse({
    purpose: row.purpose,
    group: row.group,
    private: row.private,
    listed: row.listed,
  });
  if (!parsed.success || (parsed.data.purpose === "reader" && allowed.includes("groups"))) return;
  if (registration === null) {
    const rule = approvedClient(apps, application, redirectUris, allowed);
    if (
      !rule ||
      rule.purpose !== row.purpose ||
      rule.group !== row.group ||
      rule.private !== row.private
    )
      return;
    return rule;
  }
  if (
    (restricted &&
      (row.purpose !== registrationLimits.policy.purpose ||
        row.group !== registrationLimits.policy.group ||
        row.private !== registrationLimits.policy.private ||
        row.listed !== registrationLimits.policy.listed)) ||
    Object.hasOwn(apps, application) ||
    Object.values(apps).some((a) => a.callbacks.includes(redirectUris[0] ?? ""))
  )
    return;
  const expected = registrationHash({
    ...parsed.data,
    id: row.id,
    application,
    environment,
    redirectUris,
    scopes: allowed,
  });
  if (registration === expected) return parsed.data;
}
