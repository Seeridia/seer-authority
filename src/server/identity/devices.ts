import { randomUUID } from "node:crypto";
import { and, desc, eq, exists, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { type LogoutNotice, logoutActions } from "@/lib/portal";
import { eligible, reference, type Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { record, selfEvent } from "../admin/audit";
import { browserOrigin } from "../admin/ingress";
import { readJson } from "../body";
import { oauthAccessToken, oauthClient, oauthRefreshToken, session } from "../db/auth-schema";
import { admission, auditEvent, clientPolicy, outbox, pending } from "../db/schema";
import {
  type Auth,
  allowAttempts,
  currentMember,
  denied,
  type Identity,
  keyed,
  limited,
  rejected,
  reply,
} from "./common";
import { portalContext } from "./portal-context";
import { deviceLabel, eventDevice } from "./portal-events";
import { reauthenticateSetup, setupFields } from "./security";

export const deviceRef = (key: string, id: string) => `dev_${keyed(key, `device.${id}`)}`;
export async function listDevices(tx: Tx, secret: string, userId: string, id: string) {
  const list = await tx
    .select({
      id: session.id,
      agent: session.userAgent,
      createdAt: session.createdAt,
      expiresAt: session.expiresAt,
    })
    .from(session)
    .where(and(eq(session.userId, userId), gt(session.expiresAt, new Date())))
    .orderBy(desc(session.createdAt));
  return list.map((row) => ({
    id: deviceRef(secret, row.id),
    current: id === row.id,
    label: deviceLabel(row.agent),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

// Only enrich the owner's view. A consent by itself is never a live session.
async function personalDevices(tx: Tx, app: Identity, userId: string, id: string) {
  const secret = app.settings.secret;
  const list = await listDevices(tx, secret, userId, id);
  const now = new Date();
  const accessToken = tx
    .select({ id: oauthAccessToken.id })
    .from(oauthAccessToken)
    .where(
      and(
        eq(oauthAccessToken.userId, userId),
        eq(oauthAccessToken.sessionId, pending.sessionId),
        eq(oauthAccessToken.clientId, pending.clientId),
        sql`${oauthAccessToken.referenceId} = concat(${pending.securityVersion},'.',${pending.policyVersion},'.',${pending.grantVersion})`,
        isNull(oauthAccessToken.revoked),
        gt(oauthAccessToken.expiresAt, now),
      ),
    );
  const rows = await tx
    .select({ flow: pending, name: oauthClient.name, application: clientPolicy.application })
    .from(pending)
    .leftJoin(admission, eq(admission.transactionId, pending.id))
    .innerJoin(oauthClient, eq(pending.clientId, oauthClient.clientId))
    .innerJoin(clientPolicy, eq(pending.clientId, clientPolicy.clientId))
    .where(
      and(
        eq(pending.userId, userId),
        or(
          and(
            eq(pending.state, "admitted"),
            gt(admission.expiresAt, now),
            isNull(admission.releasedAt),
          ),
          and(eq(pending.state, "redeemed"), exists(accessToken)),
        ),
      ),
    )
    .orderBy(desc(pending.createdAt));
  type Linked = { id: string; name: string; application: string | null; createdAt: string };
  const linked = new Map<string, Linked[]>();
  for (const { flow, name, application } of rows) {
    const { sessionId, clientId } = flow;
    const ref = deviceRef(secret, sessionId);
    const apps = linked.get(ref) ?? [];
    if (!name || apps.some((a) => a.id === clientId)) continue;
    const access = await eligible(
      tx,
      { userId, sessionId, clientId },
      undefined,
      app.settings.catalog,
      "granted",
    );
    if (!access || reference(access) !== reference(flow)) continue;
    apps.push({ id: clientId, name, application, createdAt: flow.createdAt.toISOString() });
    linked.set(ref, apps);
  }
  return list.map((row) => ({ ...row, apps: linked.get(row.id) ?? [] }));
}

// The database trigger associates each admitted grant with this transaction.
// One application can have several admissions. Its receipt is complete only
// after it has acknowledged all the notices for that action.
async function logoutNotices(tx: Tx, owner: string, secret: string): Promise<LogoutNotice[]> {
  const rows = await tx
    .select({
      event: auditEvent.id,
      action: sql<LogoutNotice["action"]>`${auditEvent.action}`,
      client: oauthClient.clientId,
      at: auditEvent.at,
      name: oauthClient.name,
      uris: oauthClient.redirectUris,
      state: sql<LogoutNotice["state"]>`case
        when bool_or(${outbox.state} = 'failed') then 'failed'
        when bool_and(${outbox.state} = 'sent') then 'acknowledged'
        else 'pending' end`,
    })
    .from(auditEvent)
    .innerJoin(outbox, eq(outbox.operationId, auditEvent.operationId))
    .innerJoin(oauthClient, eq(oauthClient.clientId, outbox.clientId))
    .where(
      and(
        eq(auditEvent.actor, owner),
        eq(auditEvent.decision, "allowed"),
        inArray(auditEvent.action, logoutActions),
        gt(auditEvent.at, new Date(Date.now() - 86_400_000)),
      ),
    )
    .groupBy(auditEvent.id, oauthClient.id)
    .orderBy(desc(auditEvent.at), auditEvent.id, oauthClient.clientId)
    .limit(30);
  return rows.map(({ event, action, client, uris, name, at, state }) => ({
    ref: keyed(secret, `receipt.${event}.${client}`),
    at: at.toISOString(),
    action,
    name: name ?? "未命名应用",
    host: uris[0] ? (URL.parse(uris[0])?.host ?? null) : null,
    state,
  }));
}

async function beginLogout(tx: Tx) {
  const id = randomUUID();
  await tx.execute(sql`select set_config('seer.operation_id', ${id}, true)`);
  return id;
}

export async function retireGrants(tx: Tx, owner: string, id: string, clientId?: string) {
  await tx
    .update(pending)
    .set({ state: "revoked" })
    .where(
      and(
        eq(pending.userId, owner),
        eq(pending.sessionId, id),
        clientId ? eq(pending.clientId, clientId) : undefined,
        ne(pending.state, "selecting"),
      ),
    );
  for (const token of [oauthAccessToken, oauthRefreshToken]) {
    await tx
      .update(token)
      .set({ revoked: new Date() })
      .where(
        and(
          eq(token.userId, owner),
          eq(token.sessionId, id),
          clientId ? eq(token.clientId, clientId) : undefined,
          isNull(token.revoked),
        ),
      );
  }
}

export async function confirmRemoved(tx: Tx, owner: string, id?: string) {
  const [remaining] = await tx
    .select({ id: session.id })
    .from(session)
    .where(and(eq(session.userId, owner), id ? eq(session.id, id) : undefined))
    .limit(1);
  if (remaining) throw new Error("Session deletion was not confirmed");
}

// The provider's sign-out route also clears a cookie if deletion fails.
// A browser must only receive the success response after a database check.
export async function logout(
  tx: Tx,
  auth: Auth,
  headers: Headers,
  expected?: { userId: string; id: string },
) {
  const operationId = expected ? await beginLogout(tx) : undefined;
  if (expected) {
    const [active] = await tx
      .select({ id: session.id })
      .from(session)
      .where(
        and(
          eq(session.id, expected.id),
          eq(session.userId, expected.userId),
          gt(session.expiresAt, new Date()),
        ),
      )
      .for("update");
    if (!active) throw new Error("The active session changed");
    await retireGrants(tx, expected.userId, expected.id);
  }
  const response = await auth.api.signOut({ headers, asResponse: true });
  if (!response.ok) throw new Error("Session retirement failed");
  if (expected) {
    await confirmRemoved(tx, expected.userId, expected.id);
    await selfEvent(tx, expected.userId, "signout", operationId);
  }
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("x-seer-application-logout", "unconfirmed");
  return response;
}
export async function deviceRequest(app: Identity, request: Request, path: string) {
  if (!browserOrigin(app.settings, request) || new URL(request.url).search) return denied();
  if (request.method === "GET" && (path === "sessions" || path === "logout-notices")) {
    return app.db.transaction(async (tx) => {
      const actor = await currentMember(tx, app, request.headers);
      if (!actor) return denied();
      const items =
        path === "logout-notices"
          ? await logoutNotices(tx, actor.member.id, app.settings.secret)
          : await personalDevices(tx, app, actor.member.id, actor.device.id);
      return reply(200, { items });
    });
  }
  const logoutAll = request.method === "POST" && path === "logout-all";
  const others = request.method === "POST" && path === "logout-others";
  const selectedPath =
    request.method === "DELETE"
      ? path.match(/^sessions\/(dev_[\w-]{43})(?:\/apps\/([\w-]{1,128}))?$/)
      : null;
  const target = selectedPath?.[1];
  const clientId = selectedPath?.[2];
  if (!logoutAll && !others && !target) return rejected(404);
  const raw = await readJson(request, 16384);
  const proof = z.strictObject(setupFields).safeParse(raw);
  if (!proof.success) return rejected();
  const signed = await app.auth.api.getSession({ headers: request.headers });
  if (!signed) return denied();
  if (!(await allowAttempts(app, request, "security", signed.user.id, 8))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = await currentMember(tx, app, request.headers);
    if (!actor || actor.device.id !== signed.session.id) return denied();
    if (
      (others || clientId) &&
      request.headers.get("if-match") !== `"${portalContext(app.settings.secret, actor)}"`
    )
      return rejected(412, "version_conflict");
    if (!(await reauthenticateSetup(tx, app, actor, request, raw, proof.data))) return denied();
    const owner = actor.member.id;
    const operationId = await beginLogout(tx);
    if (logoutAll) {
      await app.scoped(tx).api.revokeSessions({ headers: request.headers });
      await confirmRemoved(tx, owner);
      await retireIdentity(tx, app.settings.secret, owner);
      await selfEvent(tx, owner, "session.revoke-all", operationId);
      return reply(202, { ok: true, applicationLogout: "unconfirmed" });
    }
    const owned = await tx
      .select({ id: session.id, token: session.token })
      .from(session)
      .where(eq(session.userId, owner))
      .for("update");
    const selected = owned.filter((row) =>
      others ? row.id !== actor.device.id : deviceRef(app.settings.secret, row.id) === target,
    );
    for (const row of selected) {
      if (clientId) {
        // Never withdraw consent or affect this client's sessions on another device.
        const [active] = await tx
          .select({ id: pending.id })
          .from(pending)
          .where(
            and(
              eq(pending.userId, owner),
              eq(pending.sessionId, row.id),
              eq(pending.clientId, clientId),
              inArray(pending.state, ["admitted", "redeemed"]),
            ),
          )
          .limit(1);
        if (!active) continue;
        await retireGrants(tx, owner, row.id, clientId);
        await record(
          tx,
          {
            actor: owner,
            target: clientId,
            action: "application.logout",
            operationId,
            decision: "allowed",
            reason: "applied",
          },
          await eventDevice(tx, owner, actor.device.userAgent),
        );
      } else {
        await retireGrants(tx, owner, row.id);
        await app
          .scoped(tx)
          .api.revokeSession({ headers: request.headers, body: { token: row.token } });
        await confirmRemoved(tx, owner, row.id);
      }
    }
    if (!clientId && selected.length)
      await record(
        tx,
        {
          actor: owner,
          target: owner,
          action: others ? "session.revoke-others" : "session.revoke-self",
          operationId,
          decision: "allowed",
          reason: "applied",
        },
        await eventDevice(tx, owner, actor.device.userAgent),
      );
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "private, no-store", "x-seer-application-logout": "unconfirmed" },
    });
  });
}
