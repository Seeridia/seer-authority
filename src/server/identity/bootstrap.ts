import { randomBytes } from "node:crypto";
import { constants, type Stats } from "node:fs";
import { lstat, open, unlink, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, resolve } from "node:path";
import { APIError } from "better-auth/api";
import { and, eq, gt, isNotNull, like, lte, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { configureIdentity, type Settings } from "../authority";
import type { Database } from "../db";
import { account, verification } from "../db/auth-schema";
import { authorityAdmin } from "../db/schema";
import { keyed, lockMember, matchesPassword, proofFields } from "./common";
import { spendBackup } from "./private-session";
import { bootstrapPending, bootstrapSlot as slot } from "./proof-state";
import { claimStep, factorWindow } from "./totp";

const isPending = like(verification.identifier, "seer.bootstrap.pending.%");
const closed = "seer.bootstrap.closed";
const now = sql`clock_timestamp() at time zone 'UTC'`;
const evidence = z
  .strictObject({ ...proofFields, backupCode: z.string().min(1).max(128) })
  .required();
type BootstrapRequest = { userId: string; file: string } & (
  | { action: "issue" }
  | { action: "complete"; proof: unknown }
);
type Result = "issued" | "completed" | "denied" | "cleanup-required";

function privateMode(info: Stats, mode: number) {
  return info.uid === process.geteuid?.() && (info.mode & 0o7777) === mode;
}

async function readGrant(file: string) {
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || !privateMode(info, 0o600) || info.nlink !== 1 || info.size !== 32) return;
    const grant = Buffer.alloc(32);
    if ((await handle.read(grant)).bytesRead !== grant.length) return;
    return { grant, info };
  } finally {
    await handle.close();
  }
}

function binding(settings: Settings, userId: string, version: number, grant: Buffer) {
  return keyed(
    settings.secret,
    JSON.stringify([slot, userId, version, grant.toString("base64url")]),
  );
}

// A fixed, non-expiring id survives both account deletion and key rotation.
function seal(settings: Settings, userId: string) {
  return {
    identifier: closed,
    value: keyed(settings.secret, JSON.stringify([closed, userId])),
    expiresAt: sql`'infinity'::timestamp`,
  };
}

// No row exists to lock on the first run. This also serializes with direct
// role writes. Read the table after taking the lock, including disabled admins.
async function initialState(tx: Tx, settings: Settings) {
  await tx.execute(sql`lock table ${authorityAdmin} in share row exclusive mode`);
  const [existing] = await tx
    .select({ userId: authorityAdmin.userId })
    .from(authorityAdmin)
    .limit(1);
  if (!existing) return true;
  const record = seal(settings, existing.userId);
  await tx
    .insert(verification)
    .values({ id: slot, ...record })
    .onConflictDoUpdate({
      target: verification.id,
      set: record,
      setWhere: isPending,
    });
  return false;
}

async function issue(
  tx: Tx,
  settings: Settings,
  { userId, file }: BootstrapRequest,
  version: number,
): Promise<Result> {
  const grant = randomBytes(32);
  const ticket = {
    identifier: bootstrapPending(settings.secret, userId),
    value: binding(settings, userId, version, grant),
    expiresAt: sql`(${now}) + interval '10 minutes'`,
  };
  const issued = await tx
    .insert(verification)
    .values({ id: slot, ...ticket })
    .onConflictDoUpdate({
      target: verification.id,
      set: ticket,
      setWhere: and(isPending, lte(verification.expiresAt, now)),
    })
    .returning({ id: verification.id });
  if (!issued.length) return "denied";
  await writeFile(file, grant, { flag: "wx", mode: 0o600 });
  return "issued";
}

async function eligible(tx: Tx, userId: string) {
  const actor = await lockMember(tx, userId);
  if (
    !actor?.member.twoFactorEnabled ||
    !actor.member.emailVerified ||
    (actor.p.emailChangeUntil && actor.p.emailChangeUntil > new Date())
  )
    return;
  const credentials = await tx
    .select({ id: account.id })
    .from(account)
    .where(
      and(
        eq(account.userId, userId),
        eq(account.providerId, "credential"),
        eq(account.accountId, userId),
        isNotNull(account.password),
      ),
    )
    .for("share");
  if (credentials.length !== 1) return;
  const window = await factorWindow(tx, userId);
  if (!window || window.limited) return;
  return actor.p.securityVersion;
}

function fileRefusal(error: unknown) {
  if (!error || typeof error !== "object" || !("code" in error)) return false;
  return ["ENOENT", "ELOOP", "ENOTDIR", "EISDIR", "EEXIST"].includes(String(error.code));
}

export async function bootstrapAdmin(
  db: Database,
  settings: Settings,
  request: BootstrapRequest,
): Promise<Result> {
  try {
    return await bootstrap(db, settings, request);
  } catch (error) {
    if (
      fileRefusal(error) ||
      (error instanceof APIError && error.body?.code === "INVALID_BACKUP_CODE")
    )
      return "denied";
    throw new Error("Bootstrap unavailable");
  }
}

async function bootstrap(
  db: Database,
  settings: Settings,
  request: BootstrapRequest,
): Promise<Result> {
  // Only the pool-backed database owns the outer commit. A nested
  // transaction would release a savepoint and unlink the grant too early.
  if (!("$client" in db)) throw new Error("Expected a top-level database");
  const { userId, file } = request;
  const { origin, secret } = settings;
  if (
    !userId ||
    !secret ||
    secret.length < 32 ||
    !origin?.startsWith("https://") ||
    !URL.canParse(origin) ||
    new URL(origin).origin !== origin ||
    (request.action !== "issue" && request.action !== "complete") ||
    !file ||
    !isAbsolute(file) ||
    resolve(file) !== file
  )
    return "denied";
  const directory = await lstat(dirname(file));
  if (!directory?.isDirectory() || !privateMode(directory, 0o700)) return "denied";
  const loaded = request.action === "complete" ? await readGrant(file) : undefined;
  const result = await db.transaction<Result>(
    async (tx) => {
      if (!(await initialState(tx, settings))) return "denied";
      const version = await eligible(tx, userId);
      if (version === undefined) return "denied";
      if (request.action === "issue") return issue(tx, settings, request, version);
      const parsed = evidence.safeParse(request.proof);
      if (!parsed.success || !loaded) return "denied";
      const { password, code, backupCode } = parsed.data;
      const match = and(
        eq(verification.id, slot),
        eq(verification.identifier, bootstrapPending(secret, userId)),
        eq(verification.value, binding(settings, userId, version, loaded.grant)),
        gt(verification.expiresAt, now),
      );
      const [grant] = await tx
        .select({ id: verification.id })
        .from(verification)
        .where(match)
        .for("update");
      if (!grant) return "denied";
      const auth = configureIdentity(tx, settings);
      if (!(await matchesPassword(tx, auth, userId, password))) return "denied";
      // A rehearsal cannot exhaust the sole administrator's independent recovery path.
      if ((await auth.api.viewBackupCodes({ body: { userId } })).backupCodes.length < 2)
        return "denied";
      if (!(await claimStep(tx, secret, userId, code))) return "denied";
      await spendBackup(tx, auth, userId, backupCode);
      const spent = await tx
        .update(verification)
        .set(seal(settings, userId))
        .where(match)
        .returning({ id: verification.id });
      if (spent.length !== 1) throw new Error("Could not close grant");
      const [installed] = await tx
        .insert(authorityAdmin)
        .values({ userId })
        .returning({ id: authorityAdmin.userId });
      if (installed?.id !== userId) throw new Error("Administrator installation failed");
      return "completed";
    },
    { isolationLevel: "read committed" },
  );
  if (result === "completed" && loaded) {
    try {
      const info = await lstat(file);
      if (info.dev !== loaded.info.dev || info.ino !== loaded.info.ino) return "cleanup-required";
      await unlink(file);
    } catch {
      return "cleanup-required";
    }
  }
  return result;
}
