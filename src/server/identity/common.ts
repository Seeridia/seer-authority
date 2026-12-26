import { randomBytes } from "node:crypto";
import { and, eq, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import type { configureIdentity, Settings } from "../authority";
import type { Database } from "../db";
import { account, session, user, verification } from "../db/auth-schema";
import { attempts, principal } from "../db/schema";
import { digest } from "../provider/request";
import { isPlaceholderEmail, usableIdentity } from "./address";
import { keyed, proofId } from "./proof-state";
import { claimStep } from "./totp";

export type Auth = ReturnType<typeof configureIdentity>;
export type Identity = {
  db: Database;
  auth: Auth;
  settings: Settings;
  scoped: (tx: Tx) => Auth;
};
export const domainEmail = z
  .email()
  .trim()
  .toLowerCase()
  .max(254)
  .refine((value) => !isPlaceholderEmail(value));
export const loginIdentifier = z
  .string()
  .trim()
  .min(1)
  .max(254)
  .refine((value) => !value.includes("@") || !isPlaceholderEmail(value));
export const username = z
  .string()
  .trim()
  .min(3)
  .max(30)
  .regex(/^[a-zA-Z0-9._]+$/)
  .toLowerCase();
export const phrase = z.string().min(12).max(128);
export const secretToken = z.string().regex(/^[\w-]{43}$/);
export const random = () => randomBytes(32).toString("base64url");
export { keyed } from "./proof-state";
export function reply(status: number, data: object = { ok: true }, source?: Headers) {
  const headers = new Headers({
    "Cache-Control": "private, no-store",
    pragma: "no-cache",
    "referrer-policy": "no-referrer",
  });
  for (const cookie of source?.getSetCookie() ?? []) headers.append("set-cookie", cookie);
  if (status === 429) headers.set("Retry-After", "60");
  return Response.json(data, { status, headers });
}
export const rejected = (status = 400, code = "invalid_request") => reply(status, { code });
export const denied = () => rejected(403, "access_denied");
export const unavailable = () => rejected(503, "unavailable");
export const invalidLogin = () => rejected(401, "invalid_credentials");
export const limited = () => rejected(429, "rate_limited");
export async function findIdentity(db: Database, identifier: string) {
  const key = identifier.trim().toLowerCase();
  const [row] = await db
    .select({
      id: user.id,
      email: user.email,
      verified: user.emailVerified,
      username: user.username,
    })
    .from(user)
    .where(key.includes("@") ? eq(user.email, key) : eq(user.username, key));
  return row;
}
export async function lockMember(tx: Tx, id: string) {
  const [p] = await tx.select().from(principal).where(eq(principal.userId, id)).for("update");
  if (!p || p.disabled) return;
  const [member] = await tx.select().from(user).where(eq(user.id, id)).for("update");
  if (!member || !(await usableIdentity(tx, member))) return;
  return { member, p };
}
export type Member = NonNullable<Awaited<ReturnType<typeof lockMember>>>;
export async function matchesPassword(
  tx: Tx,
  auth: Auth,
  userId: string | undefined,
  input: string,
) {
  const credentials = userId
    ? await tx
        .select({ hash: account.password })
        .from(account)
        .where(
          and(
            eq(account.userId, userId),
            eq(account.providerId, "credential"),
            eq(account.accountId, userId),
          ),
        )
    : [];
  const hash = credentials.length === 1 && credentials[0]?.hash;
  const service = (await auth.$context).password;
  if (!hash) {
    await service.hash(input);
    return false;
  }
  return service.verify({ hash, password: input });
}

// Atomic replacement ties a proof to its purpose and owner. A later request
// invalidates the previous proof, and DELETE RETURNING gives a single winner.
export async function putProof(
  tx: Tx,
  key: string,
  kind: string,
  owner: string,
  contents: object,
  ttlMs: number | Date,
) {
  const token = random();
  const identifier = `seer.${kind}.${digest(token)}`;
  const id = proofId(key, kind, owner);
  const expiresAt = ttlMs instanceof Date ? ttlMs : new Date(Date.now() + ttlMs);
  const row = { identifier, value: JSON.stringify(contents), expiresAt };
  await tx
    .insert(verification)
    .values({ id, ...row })
    .onConflictDoUpdate({ target: verification.id, set: row });
  return { token, id, identifier, expiresAt };
}
// Look up the owner without taking a proof lock first. Re-check under
// the account lock with consumeProof before authorizing any write.
export async function inspectProof<T>(
  db: Database,
  kind: string,
  token: string,
  schema: z.ZodType<T>,
) {
  const match = eq(verification.identifier, `seer.${kind}.${digest(token)}`);
  const [proof] = await db.select().from(verification).where(match);
  if (!proof || proof.expiresAt.getTime() <= Date.now()) return;
  const parsed = schema.safeParse(JSON.parse(proof.value));
  if (parsed.success) return { data: parsed.data, expiresAt: proof.expiresAt };
}
export function cookieValue(headers: Headers, name: string) {
  const values =
    headers
      .get("cookie")
      ?.split(/;\s*/)
      .filter((line) => line.startsWith(`${name}=`)) ?? [];
  return values.length === 1 ? values[0]?.slice(name.length + 1) : undefined;
}
export function proofCookie(name: string, value: string, seconds = 180) {
  return `${name}=${value}; Secure; HttpOnly; Path=/; SameSite=Lax; Max-Age=${value ? seconds : 0}`;
}

export async function consumeProof<T>(tx: Tx, kind: string, token: string, schema: z.ZodType<T>) {
  const match = eq(verification.identifier, `seer.${kind}.${digest(token)}`);
  const [proof] = await tx.delete(verification).where(match).returning();
  if (!proof || proof.expiresAt.getTime() <= Date.now()) return;
  const result = schema.safeParse(JSON.parse(proof.value));
  if (result.success) return { data: result.data, expiresAt: proof.expiresAt };
}

// The front proxy must replace this header. Otherwise all callers share a
// conservative source bucket. No caller-supplied forwarded IP is trusted.
export async function allowAttempts(
  app: Identity,
  req: Request,
  purpose: string,
  subject: string,
  cap: number,
) {
  const { isIP } = await import("node:net");
  const ip = app.settings.trustClientIp ? req.headers.get("x-seer-client-ip") : null;
  const source = ip && isIP(ip) ? ip : "shared";
  const window = 60_000;
  const now = Date.now();
  const expiresAt = new Date(now + window);
  const candidates: [string, number][] = [
    [`${purpose}.global`, 300],
    [`${purpose}.source.${source}`, 70],
    [`${purpose}.account.${subject.toLowerCase()}`, cap],
  ];
  return app.db.transaction(async (tx) => {
    await tx.delete(attempts).where(lte(attempts.expiresAt, new Date(now)));
    for (const [scope, max] of candidates) {
      const bucket = keyed(app.settings.secret, scope);
      const [row] = await tx
        .insert(attempts)
        .values({ bucket, hits: 1, expiresAt })
        .onConflictDoUpdate({ target: attempts.bucket, set: { hits: sql`${attempts.hits}+1` } })
        .returning();
      if (!row || row.hits > max) return false;
    }
    return true;
  });
}

export const proofFields = {
  password: z.string().min(1).max(128),
  code: z
    .string()
    .regex(/^\d{6}$/)
    .optional(),
};
export const githubProofCookie = "__Host-seer.github-recent";
export function currentMember(tx: Tx, app: Identity, headers: Headers) {
  return activeMember(tx, app.scoped(tx), headers);
}
async function activeMember(tx: Tx, auth: Auth, headers: Headers) {
  const existing = await auth.api.getSession({ headers });
  if (!existing) return;
  const current = await lockMember(tx, existing.user.id);
  if (!current) return;
  const [device] = await tx
    .select()
    .from(session)
    .where(and(eq(session.id, existing.session.id), eq(session.userId, current.member.id)))
    .for("update");
  if (!device || device.expiresAt.getTime() <= Date.now()) return;
  const fresh = cookieValue(headers, githubProofCookie);
  return {
    ...current,
    device,
    ...(fresh && secretToken.safeParse(fresh).success ? { githubProofHash: digest(fresh) } : {}),
  };
}
export type Device = NonNullable<Awaited<ReturnType<typeof currentMember>>>;
export async function reauthenticate(
  tx: Tx,
  app: Identity,
  device: Device,
  proof: { password: string; code?: string },
) {
  if (!(await matchesPassword(tx, app.auth, device.member.id, proof.password))) return false;
  return (
    !device.member.twoFactorEnabled ||
    !!(proof.code && (await claimStep(tx, app.settings.secret, device.member.id, proof.code)))
  );
}
