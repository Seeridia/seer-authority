import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { record } from "../admin/audit";
import { account } from "../db/auth-schema";
import { flowId } from "../provider/browser-step";
import {
  consumeProof,
  cookieValue,
  currentMember,
  type Identity,
  inspectProof,
  type Member,
  proofCookie,
  putProof,
  reply,
  secretToken,
} from "./common";
import { connectionVersion } from "./connection-policy";
import { type Connection, connections } from "./providers";

export const connectionId = z.string().regex(/^[a-z][a-z0-9-]{0,31}$/);
export const externalSource = z.strictObject({
  id: connectionId,
  accountId: z.string(),
  version: z.string(),
});
export type Source = z.infer<typeof externalSource>;
export const loginContext = z.strictObject({
  flow: flowId.optional(),
  previous: z.string().nullable(),
  previousVersion: z.int().nullable(),
});
const targetAccount = z.strictObject({
  userId: z.string(),
  version: z.int(),
  method: connectionId,
  verified: z.boolean(),
  policy: z.string().optional(),
  source: externalSource.optional(),
});
const link = loginContext.extend({
  id: flowId,
  operation: z.enum(["link", "unlink"]),
  portal: z.boolean(),
  target: connectionId,
  revision: z.string(),
  clientId: z.string().optional(),
  account: targetAccount.optional(),
  subject: z.string().optional(),
  login: z.string().optional(),
});
export type Link = z.infer<typeof link>;
export type Pending = { token: string; data: Link; expiresAt: Date };
const cookie = (id: string) => `__Host-seer.link.${id}`;
export const clearLink = (id: string) => proofCookie(cookie(id), "");

export async function owner(tx: Tx, providerId: string, subject: string) {
  const [row] = await tx
    .select({ id: account.id, userId: account.userId })
    .from(account)
    .where(and(eq(account.providerId, providerId), eq(account.accountId, subject)));
  return row;
}
export async function binding(tx: Tx, providerId: string, userId: string) {
  const [row] = await tx
    .select({ id: account.id, subject: account.accountId })
    .from(account)
    .where(and(eq(account.providerId, providerId), eq(account.userId, userId)));
  return row;
}
export async function lockSubject(tx: Tx, providerId: string, subject: string) {
  await tx.execute(
    sql`select pg_advisory_xact_lock(hashtextextended(${JSON.stringify([providerId, subject])},1))`,
  );
}
export async function attachmentEvent(
  tx: Tx,
  userId: string,
  id: string,
  operation: "link" | "unlink",
) {
  await record(tx, {
    actor: userId,
    target: userId,
    action: `${id === "github" ? "github" : "external"}.${operation}`,
    decision: "allowed",
    reason: "applied",
    resource: id,
  });
}
export async function attach(tx: Tx, c: Connection, userId: string, subject: string) {
  const [row] = await tx
    .insert(account)
    .values({ id: randomUUID(), providerId: c.providerId, accountId: subject, userId })
    .onConflictDoNothing()
    .returning({ id: account.id });
  if (row) await attachmentEvent(tx, userId, c.id, "link");
  return row;
}

export async function validSource(
  tx: Tx,
  app: Identity,
  source: Source,
  userId: string,
  clientId?: string,
) {
  const c = connections(app.settings).find((c) => c.id === source.id);
  return (
    !!c &&
    source.version === (await connectionVersion(tx, app.settings, c.id, clientId)) &&
    (await binding(tx, c.providerId, userId))?.id === source.accountId
  );
}
export async function sameBrowser(
  tx: Tx,
  app: Identity,
  headers: Headers,
  context: z.infer<typeof loginContext>,
) {
  if (context.previous === null)
    return context.previousVersion === null && !(await app.scoped(tx).api.getSession({ headers }));
  const prior = await currentMember(tx, app, headers);
  return (
    prior?.device.id === context.previous && prior.p.securityVersion === context.previousVersion
  );
}
export async function canVerify(
  tx: Tx,
  app: Identity,
  headers: Headers,
  data: Link,
  actor: Member,
  method: string,
) {
  const list = connections(app.settings);
  const c = list.find((c) => c.id === data.target);
  if (
    !c ||
    !c.providerId ||
    list.find((source) => source.id === method)?.providerId === c.providerId
  )
    return false;
  if (data.portal && (await currentMember(tx, app, headers))?.member.id !== actor.member.id)
    return false;
  const bound = await binding(tx, c.providerId, actor.member.id);
  return data.operation === "unlink" ? !!bound : !bound;
}
// Rotate both the public selector and host-only secret on every transition.
// A proof never changes browser, client, target, purpose or absolute deadline.
export async function beginLink(
  tx: Tx,
  app: Identity,
  fields: Omit<Link, "id">,
  expiresAt = new Date(Date.now() + 600_000),
) {
  const id = randomBytes(18).toString("base64url");
  const data = link.parse({ ...fields, id });
  const { token } = await putProof(tx, app.settings.secret, "link", id, data, expiresAt);
  const seconds = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
  return reply(
    200,
    { location: `/sign-in/link?ticket=${id}` },
    new Headers({ "set-cookie": proofCookie(cookie(id), token, seconds) }),
  );
}
export async function pendingLink(
  tx: Tx,
  app: Identity,
  headers: Headers,
  id: string,
): Promise<Pending | undefined> {
  const token = cookieValue(headers, cookie(id));
  if (!token || !secretToken.safeParse(token).success) return;
  const proof = await inspectProof(tx, "link", token, link);
  if (!proof || proof.data.id !== id || !(await sameBrowser(tx, app, headers, proof.data))) return;
  const d = proof.data;
  const c = connections(app.settings).find((c) => c.id === d.target);
  if (
    !c ||
    d.revision !==
      (d.operation === "link"
        ? await connectionVersion(tx, app.settings, d.target, d.clientId)
        : c.revision)
  )
    return;
  return { token, ...proof };
}
export async function spendLink(tx: Tx, pending: Pending) {
  const used = await consumeProof(tx, "link", pending.token, link);
  return used?.data.id === pending.data.id;
}
