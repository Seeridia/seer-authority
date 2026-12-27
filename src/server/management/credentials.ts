import { BlockList, isIP } from "node:net";
import { and, eq, gt, or } from "drizzle-orm";
import { z } from "zod";
import { allScopes, applicable, tokenPattern } from "../../lib/management";
import { adminRole } from "../admin/session";
import { personalToken } from "../db/management-schema";
import { keyed, lockMember, random } from "../identity/common";
import type { ManagementContext, Token } from "./context";

function network(rule: string) {
  const [address, prefix, ...rest] = rule.split("/");
  if (!address || rest.length || address.includes("%")) return;
  const kind = isIP(address);
  if (!kind || (prefix !== undefined && !/^(0|[1-9]\d{0,2})$/.test(prefix))) return;
  const max = kind === 4 ? 32 : 128;
  const mask = prefix === undefined ? max : Number(prefix);
  if (mask > max) return;
  return { address, mask, family: kind === 4 ? ("ipv4" as const) : ("ipv6" as const) };
}
export function matchesNetwork(rules: string[], ip: string | null) {
  if (!rules.length) return true;
  if (!ip || !isIP(ip) || ip.includes("%")) return false;
  const allowed = new BlockList();
  for (const value of rules) {
    const rule = network(value);
    if (!rule) return false;
    allowed.addSubnet(rule.address, rule.mask, rule.family);
  }
  return allowed.check(ip, isIP(ip) === 4 ? "ipv4" : "ipv6");
}
const distinct = (values: string[]) => new Set(values).size === values.length;
export const configSchema = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(64)
      .regex(/^[^\p{C}]+$/u)
      .refine((v) => !v.includes("seer_pat_")),
    scopes: z.array(z.enum(allScopes)).min(1).max(allScopes.length).refine(distinct),
    apps: z
      .array(z.string().regex(/^[\w-]{1,128}$/))
      .min(1)
      .max(256)
      .refine(distinct)
      .nullable(),
    networks: z
      .array(
        z
          .string()
          .trim()
          .max(52)
          .refine((x) => !!network(x)),
      )
      .max(20)
      .refine(distinct),
    mode: z.enum(["confirm", "automatic"]),
  })
  .refine((c) => applicable(c.scopes, c.apps).length === c.scopes.length);
export function state(t: Token, revision: string, security: number, now = Date.now()) {
  if (t.state === "revoked" || !t.digest) return "revoked";
  if (t.roleRevision !== revision || t.securityVersion !== security) return "invalid";
  if (t.expiresAt && t.expiresAt.getTime() <= now) return "expired";
  return t.state;
}
export function issue(key: string) {
  const secret = "seer_pat_" + random();
  return { secret, digest: keyed(key, "personal-token." + secret), suffix: secret.slice(-4) };
}
export function authorization(req: Request, key: string) {
  const raw = req.headers.get("authorization")?.match(/^Bearer ([\w-]+)$/i)?.[1];
  if (!raw || !tokenPattern.test(raw)) return;
  return keyed(key, "personal-token." + raw);
}
export async function identify(
  { tx, req, app }: Pick<ManagementContext, "tx" | "req" | "app">,
  digest: string,
) {
  const where = or(
    eq(personalToken.digest, digest),
    and(eq(personalToken.previousDigest, digest), gt(personalToken.previousUntil, new Date())),
  );
  // Match console lock order. Re-read the verifier and state under the owner lock.
  const [hint] = await tx.select({ userId: personalToken.userId }).from(personalToken).where(where);
  if (!hint) return;
  const actor = await lockMember(tx, hint.userId);
  const grant = actor && (await adminRole(tx, actor));
  const [token] = await tx
    .select()
    .from(personalToken)
    .where(and(where, eq(personalToken.userId, hint.userId)))
    .for("update");
  if (!token) return;
  const name = actor?.member.name ?? "";
  const denied = (code: string) => ({ token, name, code });
  if (
    !actor ||
    !grant ||
    state(token, grant.revision, actor.p.securityVersion) !== "active" ||
    (token.digest !== digest &&
      (!token.previousUntil || token.previousUntil.getTime() <= Date.now())) ||
    (!token.expiresAt && !app.settings.allowPermanentTokens)
  )
    return denied("invalid_token");
  const { scopes, apps, networks, mode } = token;
  if (!configSchema.safeParse({ name: token.name, scopes, apps, networks, mode }).success)
    return denied("invalid_token");
  const ip = app.settings.trustClientIp ? req.headers.get("x-seer-client-ip") : null;
  if (!matchesNetwork(networks, ip)) return denied("source_not_allowed");
  return { token, name, code: null };
}
