import { randomBytes } from "node:crypto";
import { constants } from "node:fs";
import { lstat, open, realpath } from "node:fs/promises";
import { dirname, isAbsolute } from "node:path";
import { and, eq, gt, ne, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { retire } from "../access/revocation";
import type { Database } from "../db";
import { oauthClient } from "../db/auth-schema";
import { authorityAdmin, clientPolicy, operation, principal, serviceBinding } from "../db/schema";
import { digest } from "../provider/request";
import { record } from "./audit";
import { type Catalog, registeredPolicy, restrictedCatalog } from "./catalog";
import { clientFields } from "./client-record";

const format = z.strictObject({
  operationId: z.uuid(),
  clientId: z.string().regex(/^seer_[\da-f]{32}$/),
  clientSecret: z.string().regex(/^[\w-]{43}$/),
  serviceToken: z.string().regex(/^[\w-]{43}$/),
});
type Pair = z.infer<typeof format>;
type Manifest = { clientId: string; clientHash: string; serviceHash: string };
const random = () => randomBytes(32).toString("base64url");
function manifest(pair: Pair): Manifest {
  return {
    clientId: pair.clientId,
    clientHash: digest(pair.clientSecret),
    serviceHash: digest(pair.serviceToken),
  };
}

async function verifyParent(path: string) {
  if (!isAbsolute(path) || (await realpath(dirname(path))) !== dirname(path))
    throw new Error("Invalid directory");
  const dir = await lstat(dirname(path));
  if (!dir.isDirectory() || dir.uid !== process.geteuid?.() || (dir.mode & 0o077) !== 0)
    throw new Error("Private directory required");
}
async function readPair(path: string) {
  const f = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await f.stat();
    if (
      !stat.isFile() ||
      stat.uid !== process.geteuid?.() ||
      stat.nlink !== 1 ||
      stat.size > 2048 ||
      (stat.mode & 0o777) !== 0o600
    )
      throw new Error("Private file required");
    return format.parse(JSON.parse(await f.readFile("utf8")));
  } finally {
    await f.close();
  }
}

type Approval = typeof operation.$inferSelect;
async function approved(tx: Tx, op: Approval, target: string, apps: Catalog | undefined) {
  if (!op.approvalRole || op.expiresAt <= new Date()) throw new Error("Approval expired");
  const [grant] = await tx
    .select({ id: authorityAdmin.userId })
    .from(authorityAdmin)
    .innerJoin(principal, eq(principal.userId, authorityAdmin.userId))
    .where(
      and(
        eq(authorityAdmin.userId, op.userId),
        eq(authorityAdmin.revision, op.approvalRole),
        eq(principal.securityVersion, op.approvalSecurity ?? -1),
        eq(principal.disabled, false),
      ),
    )
    .for("share");
  const [row] = await tx
    .select({ ...clientFields, policyVersion: clientPolicy.version })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
    .where(eq(clientPolicy.clientId, target))
    .for("update");
  if (
    !grant ||
    !row ||
    row.delivery !== "pending" ||
    row.version !== op.result?.version ||
    (apps && !registeredPolicy(apps, row)) ||
    (op.action === "client.create" ? op.target !== row.application : op.target !== target) ||
    op.expiresAt <= new Date()
  )
    throw new Error("Approval invalidated");
  return row;
}

// No mutation across the file boundary is retried. First persist the intended
// digests, then write exactly once; only a matching read-back can activate it.
export async function deliverCredentials(
  db: Database,
  id: string,
  path: string,
  mode: "issue" | "reconcile" | "abandon",
) {
  await verifyParent(path);
  const where = eq(operation.id, z.uuid().parse(id));
  const apps = mode === "abandon" ? undefined : restrictedCatalog();
  if (mode === "issue") {
    const f = await open(
      path,
      constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | constants.O_NOFOLLOW,
      0o600,
    );
    try {
      const pair = await db.transaction(async (tx) => {
        await tx.execute(sql`select pg_advisory_xact_lock(417740601)`);
        const [op] = await tx.select().from(operation).where(where).for("update");
        if (
          op?.state !== "pending" ||
          !op.result ||
          !["client.create", "client.rotate"].includes(op.action)
        )
          throw new Error("No pending request");
        const pair = format.parse({
          operationId: id,
          clientId: op.result.clientId,
          clientSecret: random(),
          serviceToken: random(),
        });
        await approved(tx, op, pair.clientId, apps);
        const scope = JSON.stringify(manifest(pair));
        await tx.update(operation).set({ state: "unknown", scope }).where(where);
        await record(tx, {
          action: "client.delivery",
          target: pair.clientId,
          actor: op.userId,
          operationId: id,
          decision: "pending",
          reason: "readback_required",
        });
        return pair;
      });
      await f.writeFile(JSON.stringify(pair), "utf8");
      await f.sync();
    } finally {
      await f.close();
    }
  }
  const pair = mode === "abandon" ? null : await readPair(path);
  return db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(417740601)`);
    const [op] = await tx.select().from(operation).where(where).for("update");
    if (
      !op ||
      !["client.create", "client.rotate"].includes(op.action) ||
      typeof op.result?.clientId !== "string"
    )
      throw new Error("Unknown delivery");
    const target = op.result.clientId;
    const event = { action: "client.delivery", target, actor: op.userId, operationId: id };
    if (op.state === "done") return "already-done";
    // Match online checks: service identity first, then account and client.
    await tx
      .select({ key: serviceBinding.keyHash })
      .from(serviceBinding)
      .where(eq(serviceBinding.clientId, target))
      .orderBy(serviceBinding.keyHash)
      .for("update");
    await tx.execute(sql`select set_config('seer.operation_id', ${id}, true)`);
    if (!pair) {
      const [client] = await tx
        .select()
        .from(clientPolicy)
        .where(eq(clientPolicy.clientId, target))
        .for("update");
      if (client?.delivery !== "pending") throw new Error("Delivery superseded");
      if (op.state !== "unknown" && op.state !== "pending") throw new Error("Cannot cancel");
      // Disable when a hand-off failed. Nothing from this file was activated.
      await tx
        .update(clientPolicy)
        .set({ enabled: false, delivery: "external", version: client.version + 1 })
        .where(eq(clientPolicy.clientId, target));
      await tx.update(oauthClient).set({ disabled: true }).where(eq(oauthClient.clientId, target));
      await retire(tx, { clientId: target });
      await tx.update(operation).set({ state: "failed" }).where(where);
      await record(tx, { ...event, decision: "failed", reason: "delivery_abandoned" });
      return "abandoned";
    }
    if (
      op.state !== "unknown" ||
      pair.operationId !== id ||
      op.scope !== JSON.stringify(manifest(pair)) ||
      pair.clientId !== target ||
      op.expiresAt <= new Date()
    )
      throw new Error("Unconfirmed delivery");
    const client = await approved(tx, op, target, apps);
    const { clientHash, serviceHash } = manifest(pair);
    await tx
      .update(serviceBinding)
      .set({ disabled: true })
      .where(eq(serviceBinding.clientId, target));
    await tx.insert(serviceBinding).values({
      keyHash: serviceHash,
      clientId: target,
      expiresAt: new Date(Date.now() + 90 * 86400000),
    });
    await tx
      .update(oauthClient)
      .set({ clientSecret: clientHash, updatedAt: new Date() })
      .where(eq(oauthClient.clientId, target));
    await tx
      .update(clientPolicy)
      .set({ delivery: "ready", version: client.policyVersion + 1 })
      .where(eq(clientPolicy.clientId, target));
    const [readBack] = await tx
      .select({ id: oauthClient.clientId })
      .from(oauthClient)
      .innerJoin(serviceBinding, eq(oauthClient.clientId, serviceBinding.clientId))
      .innerJoin(clientPolicy, eq(oauthClient.clientId, clientPolicy.clientId))
      .where(
        and(
          eq(oauthClient.clientId, target),
          eq(oauthClient.clientSecret, clientHash),
          eq(serviceBinding.keyHash, serviceHash),
          eq(serviceBinding.disabled, false),
          gt(serviceBinding.expiresAt, new Date()),
          eq(clientPolicy.delivery, "ready"),
          ne(oauthClient.disabled, clientPolicy.enabled),
        ),
      );
    if (!readBack) throw new Error("Read-back failed");
    await retire(tx, { clientId: target });
    await tx.update(operation).set({ state: "done" }).where(where);
    await record(tx, { ...event, decision: "allowed", reason: "confirmed" });
    return "delivered";
  });
}
