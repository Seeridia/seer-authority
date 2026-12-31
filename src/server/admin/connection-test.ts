import { randomUUID } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { z } from "zod";
import { verification } from "../db/auth-schema";
import { adminSession } from "../db/schema";
import { consumeProof, type Identity, keyed, putProof } from "../identity/common";
import { proofId } from "../identity/proof-state";
import type { Connection } from "../identity/providers";
import { record, result } from "./audit";
import { type Acting, expired } from "./session";

export const testContext = z.strictObject({
  session: z.string(),
  admin: z.string(),
  id: z.string(),
  revision: z.string(),
  run: z.string(),
});
const kind = "connection-test";
const resultKind = "connection-test-result";
export const revisionFor = (app: Identity, c: Connection) =>
  keyed(app.settings.secret, JSON.stringify([c.id, c.revision, c.providerId]));
const scope = (session: string, id: string) => JSON.stringify([session, id]);

export async function startTest(ctx: Acting, c: Connection) {
  const { tx, app, session, userId } = ctx;
  const data = {
    session: session.id,
    admin: userId,
    id: c.id,
    revision: revisionFor(app, c),
    run: randomUUID(),
  };
  const owner = scope(session.id, c.id);
  const { token } = await putProof(tx, app.settings.secret, kind, owner, data, 120000);
  await putProof(
    tx,
    app.settings.secret,
    resultKind,
    owner,
    { ...data, status: "pending" },
    600000,
  );
  await record(
    tx,
    {
      actor: userId,
      action: "connection.test",
      target: c.id,
      decision: "pending",
      reason: "started",
    },
    ctx.requestId,
  );
  return result(200, {
    location: `${app.settings.origin}/api/v1/identity/${c.id}/test?ticket=${token}`,
  });
}

export async function testStatus(ctx: Acting, c: Connection) {
  const id = proofId(ctx.app.settings.secret, resultKind, scope(ctx.session.id, c.id));
  const [row] = await ctx.tx
    .select()
    .from(verification)
    .where(and(eq(verification.id, id), gt(verification.expiresAt, new Date())));
  if (!row) return "none";
  const parsed = testContext
    .extend({ status: z.enum(["passed", "failed", "pending"]) })
    .safeParse(JSON.parse(row.value));
  return parsed.success &&
    parsed.data.revision === revisionFor(ctx.app, c) &&
    parsed.data.admin === ctx.userId
    ? parsed.data.status
    : "none";
}

export async function acceptTest(app: Identity, c: Connection, token: string) {
  return app.db.transaction(async (tx) => {
    const proof = await consumeProof(tx, kind, token, testContext);
    if (!proof || proof.data.id !== c.id || proof.data.revision !== revisionFor(app, c)) return;
    const [active] = await tx
      .select()
      .from(adminSession)
      .where(eq(adminSession.id, proof.data.session));
    if (active && active.userId === proof.data.admin && !expired(active)) return proof.data;
  });
}

export async function finishTest(
  app: Identity,
  c: Connection,
  data: z.infer<typeof testContext>,
  passed: boolean,
  headers: Headers,
) {
  await app.db.transaction(async (tx) => {
    const [active] = await tx
      .select()
      .from(adminSession)
      .where(eq(adminSession.id, data.session))
      .for("share");
    if (
      !active ||
      active.userId !== data.admin ||
      expired(active) ||
      data.revision !== revisionFor(app, c)
    )
      return;
    const id = proofId(app.settings.secret, resultKind, scope(data.session, c.id));
    const [saved] = await tx
      .update(verification)
      .set({ value: JSON.stringify({ ...data, status: passed ? "passed" : "failed" }) })
      .where(
        and(
          eq(verification.id, id),
          eq(verification.value, JSON.stringify({ ...data, status: "pending" })),
          gt(verification.expiresAt, new Date()),
        ),
      )
      .returning({ id: verification.id });
    if (saved)
      await record(tx, {
        actor: data.admin,
        action: "connection.test",
        target: c.id,
        decision: passed ? "allowed" : "denied",
        reason: passed ? "verified" : "external_failed",
      });
  });
  // The public window never receives the admin session, profile, or test result.
  headers.set("content-type", "text/plain; charset=utf-8");
  return new Response("测试已结束。请关闭此窗口，回到管理后台刷新测试结果。", { headers });
}
