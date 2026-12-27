import { and, eq, gt, inArray, isNotNull, isNull, lte, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { disableAccount, prepareMemberships, retireIdentity } from "../access/revocation";
import { activeMembership } from "../access/rules";
import { account, session, twoFactor, user } from "../db/auth-schema";
import {
  adminSession,
  authorityAdmin,
  directoryGroup,
  membership,
  outbox,
  principal,
} from "../db/schema";
import { confirmRemoved, deviceRef, retireGrants } from "../identity/devices";
import type { Access, ManagementContext as Acting } from "../management/context";
import { fault, record } from "./audit";
import { groupKey } from "./catalog";
import type { Plan } from "./commands";

const name = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[^\p{C}]+$/u);
const replaceGroups = z.strictObject({
  groups: z
    .array(groupKey)
    .max(100)
    .refine((values) => new Set(values).size === values.length),
});
const changeGroup = z.strictObject({ name });
const makeGroup = changeGroup.extend({ key: groupKey });
const status = z.strictObject({
  status: z.enum(["active", "disabled"]),
  reasonCode: z.enum(["access_removed", "security_review", "restored"]),
});
const role = z.strictObject({
  role: z.literal("authority_admin"),
  granted: z.boolean(),
});

// The address rule also applies to search predicates and recovery counts.
export const contactAddress = sql`btrim(${user.email}) !~* '(@|[.])invalid[.]?$'`;
// Match readyFactor even in recovery, when the enabled flag may stay true.
export const factorReady = sql<boolean>`(${user.twoFactorEnabled} is true and
  (select count(*)=1 and bool_and(f.verified is true) from ${twoFactor} f where f.user_id=${user.id}))`;

async function hasRecovery(tx: Tx, filter: ReturnType<typeof eq>) {
  const [row] = await tx
    .select({ id: user.id })
    .from(user)
    .innerJoin(principal, eq(principal.userId, user.id))
    .innerJoin(twoFactor, eq(twoFactor.userId, user.id))
    .innerJoin(
      account,
      and(
        eq(account.userId, user.id),
        eq(account.providerId, "credential"),
        eq(account.accountId, user.id),
      ),
    )
    .leftJoin(authorityAdmin, eq(authorityAdmin.userId, user.id))
    .where(
      and(
        filter,
        eq(user.emailVerified, true),
        contactAddress,
        factorReady,
        eq(principal.disabled, false),
        isNotNull(account.password),
        or(isNull(principal.emailChangeUntil), lte(principal.emailChangeUntil, new Date())),
      ),
    )
    .limit(1)
    .for("share", { of: [principal, user, twoFactor, account] });
  return !!row;
}

export async function directoryChange(
  ctx: Acting | Access,
  path: string,
  body: unknown,
): Promise<Plan | Response> {
  const { tx, req, userId, app, requestId } = ctx;
  const invalid = () => fault(400, "invalid_request", requestId);
  const hidden = () => fault(404, "not_found", requestId);
  const method = req.method;
  const notice = path.match(/^deliveries\/([a-f0-9-]{36})\/retry$/)?.[1];
  if (notice && method === "POST" && body === undefined) {
    const criteria = and(eq(outbox.id, notice), eq(outbox.state, "failed"));
    const [row] = await tx.select().from(outbox).where(criteria).for("update");
    if (!row) return hidden();
    return {
      action: "notice.retry",
      target: notice,
      version: row.version,
      perform: async () => {
        await tx
          .update(outbox)
          .set({
            state: "ready",
            lease: null,
            due: new Date(),
            attempts: 0,
            version: row.version + 1,
          })
          .where(criteria);
        return { status: 202 };
      },
    };
  }
  if (path === "groups" && method === "POST") {
    const parsed = makeGroup.safeParse(body);
    if (!parsed.success) return invalid();
    const { key } = parsed.data;
    if ((await tx.select().from(directoryGroup).where(eq(directoryGroup.key, key))).length)
      return fault(409, "group_exists", requestId);
    return {
      action: "group.create",
      target: key,
      perform: async () => {
        await tx.insert(directoryGroup).values(parsed.data);
        return { status: 201, data: { key, version: 1 } };
      },
    };
  }
  const group = path.match(/^groups\/([a-z][a-z0-9-]{1,62})$/)?.[1];
  if (group && method === "PATCH") {
    const parsed = changeGroup.safeParse(body);
    if (!parsed.success) return invalid();
    const where = eq(directoryGroup.key, group);
    const [row] = await tx.select().from(directoryGroup).where(where).for("update");
    if (!row) return hidden();
    return {
      action: "group.rename",
      target: group,
      version: row.version,
      perform: async () => {
        await tx
          .update(directoryGroup)
          .set({ name: parsed.data.name, version: row.version + 1 })
          .where(where);
        return { status: 200, data: { key: group, version: row.version + 1 } };
      },
    };
  }
  const membershipRoute = path.match(/^groups\/([a-z][a-z0-9-]{1,62})\/members\/([\w-]{1,128})$/);
  const memberRoute = path.match(
    /^users\/([\w-]{1,128})(?:\/(role|groups|sessions)|\/sessions\/(dev_[\w-]{43}))?$/,
  );
  const target = membershipRoute?.[2] ?? memberRoute?.[1];
  if (!target) return hidden();
  const where = eq(principal.userId, target);
  const [owner] = await tx.select().from(principal).where(where).for("update");
  if (!owner) return hidden();
  const { version } = owner;
  const changed = () =>
    tx
      .update(principal)
      .set({ version: version + 1 })
      .where(where);
  const groupId = membershipRoute?.[1];
  if (groupId && method === "PATCH") {
    if ("token" in ctx || !ctx.device) return hidden();
    const input = z
      .strictObject({
        until: z.iso.datetime().nullable(),
        note: z
          .string()
          .trim()
          .max(128)
          .regex(/^[^\p{C}]*$/u)
          .optional(),
      })
      .safeParse(body);
    if (!input.success) return invalid();
    const expiresAt = input.data.until ? new Date(input.data.until) : null;
    if (expiresAt && !(expiresAt.getTime() > Date.now())) return invalid();
    const current = and(
      eq(membership.group, groupId),
      eq(membership.userId, target),
      activeMembership,
    );
    const [member] = await tx.select().from(membership).where(current).for("update");
    if (!member) return fault(409, "membership_changed", requestId);
    if (expiresAt) {
      const check = await prepareMemberships(
        tx,
        owner,
        [{ group: groupId, present: false }],
        userId,
      );
      if (typeof check === "string") return fault(409, check, requestId);
      if (!check) return fault(409, "membership_changed", requestId);
    }
    return {
      action: "member.expiry",
      resource: groupId,
      target,
      version,
      perform: async () => {
        const rows = await tx
          .update(membership)
          .set({
            expiresAt,
            expiryNote: expiresAt ? input.data.note || null : null,
          })
          .where(
            and(
              current,
              expiresAt
                ? sql`statement_timestamp() < ${expiresAt.toISOString()}::timestamptz`
                : undefined,
            ),
          )
          .returning({ id: membership.userId });
        if (!rows.length) return { status: 409, data: { code: "membership_changed" } };
        await changed();
        return { status: 204 };
      },
    };
  }
  if (groupId && (method === "PUT" || method === "DELETE")) {
    if (body !== undefined) return invalid();
    if (!(await tx.select().from(directoryGroup).where(eq(directoryGroup.key, groupId))).length)
      return hidden();
    const present = method === "PUT";
    const apply = await prepareMemberships(tx, owner, [{ group: groupId, present }], userId);
    if (!apply) return fault(409, "membership_changed", requestId);
    if (typeof apply === "string") return fault(409, apply, requestId);
    return {
      action: present ? "member.add" : "member.remove",
      resource: groupId,
      target,
      version,
      perform: async () => {
        await apply();
        await changed();
        return { status: 204 };
      },
    };
  }
  if (memberRoute?.[2] === "groups") {
    if (method !== "PUT") return hidden();
    const input = replaceGroups.safeParse(body);
    if (!input.success) return invalid();
    const desired = new Set(input.data.groups);
    const current = await tx
      .select({ key: membership.group })
      .from(membership)
      .where(and(eq(membership.userId, target), activeMembership));
    const before = new Set(current.map((row) => row.key));
    const keys = [...new Set([...before, ...desired])].sort();
    const changes = keys.filter((key) => before.has(key) !== desired.has(key));
    if (!changes.length) return fault(409, "membership_changed", requestId);
    // Validate the complete selection before preparing a proof. Never replace
    // unknown memberships or apply an authorized subset of a failed request.
    const known = await tx
      .select({ key: directoryGroup.key })
      .from(directoryGroup)
      .where(inArray(directoryGroup.key, keys))
      .orderBy(directoryGroup.key)
      .for("share");
    if (known.length !== keys.length) return hidden();
    const apply = await prepareMemberships(
      tx,
      owner,
      changes.map((group) => ({ group, present: desired.has(group) })),
      userId,
    );
    if (!apply) return fault(409, "membership_changed", requestId);
    if (typeof apply === "string") return fault(409, apply, requestId);
    return {
      action: "member.update",
      target,
      version,
      perform: async (operationId) => {
        await apply();
        for (const resource of changes) {
          const present = desired.has(resource);
          await record(
            tx,
            {
              actor: userId,
              ...("token" in ctx ? { source: ctx.source, tokenId: ctx.token.id } : {}),
              target,
              action: present ? "member.add" : "member.remove",
              decision: "allowed",
              reason: "applied",
              resource,
              operationId,
            },
            requestId,
          );
        }
        await changed();
        return {
          status: 200,
          data: { version: version + 1, groups: [...desired].sort() },
        };
      },
    };
  }
  if (memberRoute?.[2] === "sessions") {
    if (method !== "DELETE") return hidden();
    if (target === userId || body !== undefined) return invalid();
    const [live] = await tx
      .select({ id: session.id })
      .from(session)
      .where(and(eq(session.userId, target), gt(session.expiresAt, new Date())))
      .limit(1)
      .for("update");
    if (!live) return hidden();
    return {
      // The self-service session.revoke-all action belongs only in the
      // actor's personal activity. Admin revocations have a separate subject.
      action: "session.revoke",
      resource: "all",
      target,
      version,
      perform: async () => {
        await retireIdentity(tx, app.settings.secret, target, undefined, owner.emailChangeUntil);
        await confirmRemoved(tx, target);
        return {
          status: 202,
          data: { applicationLogout: "unconfirmed", version: version + 1 },
        };
      },
    };
  }
  const device = memberRoute?.[3];
  if (device && method === "DELETE") {
    if (target === userId || body !== undefined) return invalid();
    const owned = await tx
      .select({ id: session.id })
      .from(session)
      .where(and(eq(session.userId, target), gt(session.expiresAt, new Date())))
      .for("update");
    const selected = owned.find((s) => deviceRef(app.settings.secret, s.id) === device);
    if (!selected) return hidden();
    return {
      action: "session.revoke",
      resource: device,
      target,
      version,
      perform: async () => {
        await retireGrants(tx, target, selected.id);
        await tx
          .delete(session)
          .where(and(eq(session.id, selected.id), eq(session.userId, target)));
        await confirmRemoved(tx, target, selected.id);
        await changed();
        return {
          status: 202,
          data: { applicationLogout: "unconfirmed", version: version + 1 },
        };
      },
    };
  }
  if (!memberRoute || device || method !== "PATCH") return hidden();
  const grant = eq(authorityAdmin.userId, target);
  const [admin] = await tx.select().from(authorityAdmin).where(grant).for("update");
  const last = async () =>
    admin && !owner.disabled && !(await hasRecovery(tx, ne(authorityAdmin.userId, target)));
  if (memberRoute[2] === "role") {
    const parsed = role.safeParse(body);
    if (!parsed.success) return invalid();
    const { granted } = parsed.data;
    if (granted === !!admin) return fault(409, "role_changed", requestId);
    if (!granted && (await last())) return fault(409, "last_administrator", requestId);
    if (granted && !(await hasRecovery(tx, eq(user.id, target))))
      return fault(409, "recovery_required", requestId);
    return {
      action: granted ? "role.grant" : "role.revoke",
      target,
      version,
      perform: async () => {
        if (granted) await tx.insert(authorityAdmin).values({ userId: target });
        else await tx.delete(authorityAdmin).where(grant);
        await tx.delete(adminSession).where(eq(adminSession.userId, target));
        await changed();
        return { status: 200, data: { version: version + 1 } };
      },
    };
  }
  const parsed = status.safeParse(body);
  if (!parsed.success) return invalid();
  const disabled = parsed.data.status === "disabled";
  if (disabled && (await last())) return fault(409, "last_administrator", requestId);
  return {
    action: disabled ? "user.disable" : "user.enable",
    reason: parsed.data.reasonCode,
    target,
    version,
    perform: async () => {
      if (disabled !== owner.disabled)
        await disableAccount(tx, app.settings.secret, target, disabled);
      else
        await tx
          .update(principal)
          .set({ version: sql`${principal.version}+1` })
          .where(where);
      return {
        status: 200,
        data: {
          version: version + 1,
          status: parsed.data.status,
          applicationLogout: disabled ? "unconfirmed" : undefined,
        },
      };
    },
  };
}
