import { randomUUID } from "node:crypto";
import { symmetricEncrypt } from "better-auth/crypto";
import { generateExportedKeyPair } from "better-auth/plugins/jwt";
import { eq, sql } from "drizzle-orm";
import { record } from "../admin/audit";
import { configureIdentity, type Settings } from "../authority";
import type { Database } from "../db";
import { jwks } from "../db/auth-schema";
import { signingRollover } from "../db/schema";
import { signingProbe } from "./health";

const algorithm = "RS256";
const day = 86400_000;
const byAlgorithm = eq(signingRollover.algorithm, algorithm);
export const rolloverModes = [
  "status",
  "init",
  "stage",
  "republish",
  "activate",
  "retire",
] as const;
export type KeyMode = (typeof rolloverModes)[number];
type Ring = typeof signingRollover.$inferSelect;
async function snapshot(db: Database) {
  const [state] = await db.select().from(signingRollover).where(byAlgorithm);
  const records = await db
    .select({ id: jwks.id, alg: jwks.alg, expiresAt: jwks.expiresAt })
    .from(jwks);
  const live = records.filter((k) => !k.expiresAt || k.expiresAt > new Date());
  if (
    live.length > 1 ||
    records.some((k) => k.alg !== algorithm) ||
    records.length !== (state ? 2 : live.length)
  )
    throw new Error("Ambiguous signing key set");
  const active = live[0]?.id ?? null;
  if (state && active !== (state.activatedAt ? state.nextId : state.previousId))
    throw new Error("Inconsistent signing key set");
  return { active, state };
}
function summary(active: string | null, state?: Ring) {
  const since = state?.activatedAt ?? state?.publishedAt;
  return {
    active,
    phase: !active ? "empty" : !state ? "stable" : state.activatedAt ? "overlap" : "published",
    previous: state?.previousId ?? null,
    next: state?.nextId ?? null,
    earliestChange: since ? new Date(since.getTime() + day).toISOString() : null,
  };
}

// Pin every mutating transition to the kid observed by the operator. A failed
// or interrupted command can be resolved with status without issuing a new key.
export async function manageKeys(
  db: Database,
  settings: Settings,
  mode: KeyMode,
  expected?: string,
) {
  if (
    !rolloverModes.includes(mode) ||
    !settings.origin.startsWith("https://") ||
    new URL(settings.origin).origin !== settings.origin ||
    settings.secret.length < 32
  )
    throw new Error("Invalid key configuration");
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(417740602)`);
    const { active, state } = await snapshot(tx);
    if (mode === "status") return summary(active, state);
    const auth = configureIdentity(tx, settings);
    const probe = () => signingProbe(auth, `${settings.origin}/api/auth`);
    const now = new Date();
    const expired = new Date(now.getTime() - 1000);
    if (mode === "init") {
      if (active || expected) throw new Error("Already initialized");
      await auth.api.getJwks();
    } else {
      if (!active || (await probe()) !== active) throw new Error("Invalid active key");
      if (mode === "stage") {
        if (state || expected !== active) throw new Error("Stale issuer state");
        const { publicWebKey, privateWebKey } = await generateExportedKeyPair({
          jwks: { keyPairConfig: { alg: algorithm } },
        });
        const nextId = randomUUID();
        const sealed = await symmetricEncrypt({
          key: (await auth.$context).secretConfig,
          data: JSON.stringify(privateWebKey),
        });
        // Better Auth publishes expired keys during the JWKS grace period but
        // excludes them from signing. Prepublish without changing the active kid.
        await tx.insert(jwks).values({
          id: nextId,
          publicKey: JSON.stringify(publicWebKey),
          privateKey: JSON.stringify(sealed),
          createdAt: new Date(),
          expiresAt: expired,
          alg: algorithm,
        });
        await tx
          .insert(signingRollover)
          .values({ algorithm, previousId: active, nextId, publishedAt: new Date() });
      } else {
        if (!state) throw new Error("No pending rotation");
        if (mode === "retire") {
          if (
            expected !== state.previousId ||
            !state.activatedAt ||
            now.getTime() - state.activatedAt.getTime() < day
          )
            throw new Error("Overlap incomplete");
          await tx.delete(signingRollover).where(byAlgorithm);
          await tx.delete(jwks).where(eq(jwks.id, state.previousId));
        } else {
          if (state.activatedAt || expected !== state.nextId) throw new Error("Stale rotation");
          if (mode === "republish") {
            await tx.update(jwks).set({ expiresAt: expired }).where(eq(jwks.id, state.nextId));
            await tx.update(signingRollover).set({ publishedAt: now }).where(byAlgorithm);
          } else {
            const age = now.getTime() - state.publishedAt.getTime();
            if (age < day || age > 29 * day) throw new Error("Outside publication window");
            const published = await auth.api.getJwks();
            if (!published.keys.some((k) => k.kid === expected))
              throw new Error("Next key missing from JWKS");
            await tx.update(jwks).set({ expiresAt: expired }).where(eq(jwks.id, active));
            await tx
              .update(jwks)
              .set({ createdAt: now, expiresAt: null })
              .where(eq(jwks.id, state.nextId));
            await tx.update(signingRollover).set({ activatedAt: now }).where(byAlgorithm);
          }
        }
      }
    }
    const after = await snapshot(tx);
    const signed = await probe();
    const published = (await auth.api.getJwks()).keys.map((k) => k.kid);
    if (
      !after.active ||
      signed !== after.active ||
      !published.includes(signed) ||
      (after.state &&
        (!published.includes(after.state.nextId) || !published.includes(after.state.previousId))) ||
      (mode === "retire" && published.includes(expected ?? "")) ||
      (mode === "activate" && signed !== expected)
    )
      throw new Error("Signing read-back mismatch");
    await record(tx, {
      action: `signing.${mode}`,
      target: expected ?? signed,
      decision: "allowed",
      reason: "confirmed",
    });
    return summary(after.active, after.state);
  });
}
