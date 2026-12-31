import { and, desc, eq, gt, gte, isNull, sql } from "drizzle-orm";
import { z } from "zod";
import {
  type Application,
  type Book,
  bookSchema,
  dependencies,
  effective,
  policyMinutes,
  regress,
  type Subject,
  testSchema,
  warnings,
} from "../../lib/policy";
import { invalidate } from "../access/revocation";
import { activeMembership, application, membershipAllows, published } from "../access/rules";
import { oauthClient, user } from "../db/auth-schema";
import {
  accessTests,
  admission,
  auditEvent,
  clientPolicy,
  directoryGroup,
  membership,
  outbox,
  pending,
  principal,
  publishedAccess,
} from "../db/schema";
import { keyed } from "../identity/common";
import { allowedConnections } from "../identity/connection-policy";
import type { ManagementContext as Acting } from "../management/context";
import { frameOrigins } from "../provider/frame-origin";
import { fault, result } from "./audit";
import { registeredPolicy } from "./catalog";
import { clientFields, protocolFields, validProtocol } from "./client-record";
import type { Plan } from "./commands";
import { factorReady } from "./directory";

export async function directory({ tx, app }: Acting) {
  const rows = await tx
    .select({
      record: clientPolicy,
      ...clientFields,
      ...protocolFields,
      disabled: oauthClient.disabled,
    })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(clientPolicy.clientId, oauthClient.clientId))
    .orderBy(clientPolicy.clientId);
  const apps = rows.map((x) => {
    const item = application(x.record, x.name ?? "", x.redirectUris);
    if (x.purpose !== "reader" && !x.binding) item.unavailable = "应用的服务凭据已过期或不可用";
    else if (
      x.disabled !== false ||
      !validProtocol(x) ||
      !registeredPolicy(app.settings.catalog ?? {}, x)
    )
      item.unavailable = "应用接入配置无效";
    return item;
  });
  const groups = await tx
    .select({ key: directoryGroup.key, name: directoryGroup.name })
    .from(directoryGroup)
    .orderBy(directoryGroup.name);
  const people = await tx
    .select({
      id: user.id,
      name: user.name,
      username: user.username,
      version: principal.version,
      disabled: principal.disabled,
      mfa: factorReady,
      emailVerified: user.emailVerified,
      groups: sql<
        string[]
      >`array(select ${membership.group} from ${membership} where ${membership.userId}=${user.id} and ${activeMembership} order by ${membership.group})`,
    })
    .from(user)
    .innerJoin(principal, eq(principal.userId, user.id))
    .orderBy(user.name);
  const [suite] = await tx.select().from(accessTests).where(eq(accessTests.key, "suite"));
  return {
    apps,
    people,
    groups,
    tests: suite?.cases ?? [],
    testVersion: suite?.version ?? 1,
  };
}
// Revoke first. The outbox trigger needs to see the original expiry to
// distinguish a newly terminated session from one that had already expired.
export async function capSessions(tx: Acting["tx"], clientId: string, minutes: number) {
  const deadline = sql`${admission.startedAt} + (${minutes}::int * interval '1 minute')`;
  const active = and(
    eq(admission.transactionId, pending.id),
    eq(pending.clientId, clientId),
    eq(pending.state, "admitted"),
    isNull(admission.releasedAt),
    sql`${admission.expiresAt} > now()`,
  );
  await tx
    .update(pending)
    .set({ state: "revoked" })
    .from(admission)
    .where(and(active, sql`${deadline} <= now()`));
  await tx
    .update(admission)
    .set({ expiresAt: deadline })
    .from(pending)
    .where(and(active, sql`${deadline} < ${admission.expiresAt}`));
}

export async function accessRead(ctx: Acting) {
  const { tx } = ctx;
  const info = await directory(ctx);
  const current = await published(tx);
  const history = await tx
    .select({
      version: publishedAccess.version,
      at: publishedAccess.at,
      book: publishedAccess.document,
    })
    .from(publishedAccess)
    .orderBy(desc(publishedAccess.version))
    .limit(12);
  const live = await tx
    .select({
      flowId: pending.id,
      proof: pending.verifiedAt,
      clientId: pending.clientId,
      userId: pending.userId,
      at: admission.startedAt,
      until: admission.expiresAt,
    })
    .from(pending)
    .innerJoin(admission, eq(admission.transactionId, pending.id))
    .where(
      and(
        eq(pending.state, "admitted"),
        isNull(admission.releasedAt),
        gt(admission.expiresAt, new Date()),
      ),
    );
  const sessions = live.map(({ flowId, proof, ...item }) => ({
    ...item,
    proof: !!proof,
    ref: keyed(ctx.app.settings.secret, "app-session." + flowId),
  }));
  const at = new Date();
  const daily = await tx
    .select({
      clientId: auditEvent.target,
      day: sql<string>`to_char(${auditEvent.at} at time zone 'Asia/Shanghai','YYYY-MM-DD')`,
      decision: auditEvent.decision,
      count: sql<number>`count(*)::integer`,
    })
    .from(auditEvent)
    .where(
      and(
        eq(auditEvent.action, "app.access"),
        gte(auditEvent.at, new Date(at.getTime() - 7 * 86400000)),
      ),
    )
    .groupBy(
      auditEvent.target,
      auditEvent.decision,
      sql`to_char(${auditEvent.at} at time zone 'Asia/Shanghai','YYYY-MM-DD')`,
    );
  const notices = await tx
    .select({
      clientId: outbox.clientId,
      state: outbox.state,
      count: sql<number>`count(*)::integer`,
    })
    .from(outbox)
    .groupBy(outbox.clientId, outbox.state);
  return result(200, {
    ...current,
    ...info,
    sessions,
    daily,
    notices,
    history,
    at,
    github: (await allowedConnections(ctx.tx, ctx.app.settings)).some((c) => c.id === "github"),
    email: !!ctx.app.settings.mailer,
    ...frameOrigins(ctx.app.settings),
    issuer: ctx.app.settings.origin + "/api/auth",
  });
}

export function validateReferences(
  book: Book,
  apps: Application[],
  people: Subject[],
  groups: { key: string }[],
) {
  const keys = new Set([
    "everyone",
    ...people.map((u) => "user:" + u.id),
    ...groups.map((g) => "group:" + g.key),
    ...book.sets.map((s) => "set:" + s.id),
  ]);
  if (
    book.sets.some((s) => s.members.some((c) => !keys.has(c))) ||
    book.rules.some((r) => [...r.include, ...r.exclude, ...r.require].some((c) => !keys.has(c)))
  )
    return false;
  return book.apps.every((b) => {
    const a = apps.find((x) => x.id === b.clientId);
    return (
      !!a &&
      (!b.registeredGroup || (a.managed && !!a.group && !b.order.length)) &&
      !(a.managed && (b.fallback || !b.mfa || b.minutes > 30)) &&
      (!a.private || b.privateNetwork) &&
      b.origins.every((o) => a.redirects.some((s) => new URL(s).origin === o))
    );
  });
}
const suiteInput = z.strictObject({
  tests: z
    .array(testSchema)
    .max(200)
    .refine((ls) => new Set(ls.map((t) => t.id)).size === ls.length),
});
const input = z.strictObject({
  book: bookSchema,
  testVersion: z.number().int().positive(),
});
export async function accessChange(
  ctx: Acting,
  body: unknown,
  tests: boolean,
): Promise<Plan | Response> {
  const { tx, userId, requestId } = ctx;
  const invalid = () => fault(400, "invalid_request", requestId);
  const data = await directory(ctx);
  if (tests) {
    const parsed = suiteInput.safeParse(body);
    if (!parsed.success) return invalid();
    const cases = parsed.data.tests;
    if (
      cases.some(
        (t) =>
          !data.apps.some((a) => a.id === t.clientId) ||
          !data.people.some((u) => u.id === t.userId) ||
          t.expected === "unknown",
      )
    )
      return invalid();
    return {
      action: "policy.tests",
      target: "suite",
      version: data.testVersion,
      perform: async () => {
        const version = data.testVersion + 1;
        await tx.insert(accessTests).values({ key: "suite", version, cases }).onConflictDoUpdate({
          target: accessTests.key,
          set: { version, cases },
        });
        return { status: 200, data: { version } };
      },
    };
  }
  const parsed = input.safeParse(body);
  if (!parsed.success) return invalid();
  const { book, testVersion } = parsed.data;
  const before = await published(tx);
  if (testVersion !== data.testVersion) return fault(412, "version_conflict", requestId);
  if (!validateReferences(book, data.apps, data.people, data.groups)) return invalid();
  if (
    data.apps.some(
      (a) =>
        before.book.apps.some((b) => b.clientId === a.id) &&
        !book.apps.some((b) => b.clientId === a.id),
    )
  )
    return invalid();
  const affected = data.apps.filter((a) => dependencies(book, a) !== dependencies(before.book, a));
  if (affected.length) {
    const waiting = await tx
      .select({ id: clientPolicy.clientId })
      .from(clientPolicy)
      .where(eq(clientPolicy.delivery, "pending"));
    if (waiting.some((row) => affected.some((a) => a.id === row.id)))
      return fault(409, "delivery_pending", requestId);
  }
  if (affected.some((a) => warnings(book, a, data.people).length))
    return fault(409, "policy_shadowed", requestId);
  if (regress(book, data.apps, data.people, data.tests).some((t) => !t.passed))
    return fault(409, "regression_failed", requestId);
  return {
    action: "policy.publish",
    target: "v" + (before.version + 1),
    version: before.version,
    requireNewCode: true,
    perform: async () => {
      for (const a of affected) {
        const prev = effective(before.book, a),
          next = effective(book, a);
        await tx
          .update(clientPolicy)
          .set({ revision: sql`${clientPolicy.revision}+1` })
          .where(eq(clientPolicy.clientId, a.id));
        // The issuer cannot establish the old session's private ingress. A newly
        // required factor, however, only needs to retire unverified logins.
        if ((!prev.privateNetwork && next.privateNetwork) || (!prev.mfa && next.mfa)) {
          await tx
            .update(pending)
            .set({ state: "revoked" })
            .where(
              and(
                eq(pending.clientId, a.id),
                !prev.privateNetwork && next.privateNetwork
                  ? undefined
                  : isNull(pending.verifiedAt),
              ),
            );
        }
        const limit = policyMinutes(a, next);
        if (limit < policyMinutes(a, prev)) await capSessions(tx, a.id, limit);
        for (const u of data.people) {
          if (
            membershipAllows(before.book, a, u.id, u.groups) &&
            !membershipAllows(book, a, u.id, u.groups)
          )
            await invalidate(tx, u.id, a.id);
        }
      }
      const version = before.version + 1;
      await tx.insert(publishedAccess).values({ version, document: book, actor: userId });
      return { status: 200, data: { version, affected: affected.length } };
    },
  };
}
export async function closeClientSessions(
  ctx: Acting,
  clientId: string,
  handle: string,
): Promise<Plan | Response> {
  const sessions = await ctx.tx
    .select({ id: pending.id, target: pending.userId })
    .from(pending)
    .innerJoin(admission, eq(admission.transactionId, pending.id))
    .where(
      and(
        eq(pending.state, "admitted"),
        eq(pending.clientId, clientId),
        isNull(admission.releasedAt),
        gt(admission.expiresAt, new Date()),
      ),
    );
  const active = sessions.find(
    (row) => keyed(ctx.app.settings.secret, "app-session." + row.id) === handle,
  );
  if (!active) return fault(404, "not_found", ctx.requestId);
  const { target } = active;
  const [owner] = await ctx.tx
    .select()
    .from(principal)
    .where(eq(principal.userId, target))
    .for("update");
  const [app] = await ctx.tx
    .select()
    .from(clientPolicy)
    .where(eq(clientPolicy.clientId, clientId))
    .for("share");
  if (!app || !owner) return fault(404, "not_found", ctx.requestId);
  return {
    action: "client.signout",
    target,
    resource: clientId,
    version: owner.version,
    requireNewCode: true,
    perform: async () => {
      await ctx.tx
        .update(pending)
        .set({ state: "revoked" })
        .where(and(eq(pending.id, active.id), eq(pending.state, "admitted")));
      await ctx.tx
        .update(principal)
        .set({ version: owner.version + 1 })
        .where(eq(principal.userId, target));
      return { status: 204 };
    },
  };
}
