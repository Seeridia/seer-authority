import { and, desc, eq, gt, isNull, ne } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { retireIdentity } from "../access/revocation";
import { selfEvent } from "../admin/audit";
import { readJson } from "../body";
import { oauthAccessToken, session } from "../db/auth-schema";
import { pending } from "../db/schema";
import {
  type Auth,
  allowAttempts,
  currentMember,
  denied,
  type Identity,
  keyed,
  limited,
  proofFields,
  reauthenticate,
  rejected,
  reply,
} from "./common";

export const deviceRef = (key: string, id: string) => `dev_${keyed(key, `device.${id}`)}`;
// User-Agent is self-reported. Only return coarse labels from this allowlist,
// never the supplied string. No part of a label participates in authorization.
const browsers = [
  [/Edg(?:e|A|iOS)?\//i, "Edge"],
  [/Firefox\/|FxiOS\//i, "Firefox"],
  [/OPR\//i, "Opera"],
  [/Chrome\/|CriOS\//i, "Chrome"],
  [/Version\/.+Safari\//i, "Safari"],
] as const;
const systems = [
  [/iPhone|iPad|iPod/i, "iOS"],
  [/Android/i, "Android"],
  [/Windows/i, "Windows"],
  [/Macintosh/i, "macOS"],
  [/CrOS/i, "ChromeOS"],
  [/Linux/i, "Linux"],
] as const;

function labelFor(agent: string | null) {
  const text = agent?.slice(0, 512) ?? "";
  return (
    [browsers, systems]
      .map((list) => list.find(([pattern]) => pattern.test(text))?.[1])
      .filter(Boolean)
      .join(" · ") || "未知设备"
  );
}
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
    label: labelFor(row.agent),
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt.toISOString(),
  }));
}

export async function retireGrants(tx: Tx, owner: string, id: string) {
  await tx
    .update(pending)
    .set({ state: "revoked" })
    .where(
      and(eq(pending.userId, owner), eq(pending.sessionId, id), ne(pending.state, "selecting")),
    );
  await tx
    .update(oauthAccessToken)
    .set({ revoked: new Date() })
    .where(
      and(
        eq(oauthAccessToken.userId, owner),
        eq(oauthAccessToken.sessionId, id),
        isNull(oauthAccessToken.revoked),
      ),
    );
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
    await selfEvent(tx, expected.userId, "signout");
  }
  response.headers.set("cache-control", "private, no-store");
  response.headers.set("x-seer-application-logout", "unconfirmed");
  return response;
}
export async function deviceRequest(app: Identity, request: Request, path: string) {
  const origin = request.headers.get("origin");
  if (origin && origin !== app.settings.origin) return denied();
  if (request.method === "GET" && path === "sessions") {
    return app.db.transaction(async (tx) => {
      const actor = await currentMember(tx, app, request.headers);
      if (!actor) return denied();
      return reply(200, {
        items: await listDevices(tx, app.settings.secret, actor.member.id, actor.device.id),
      });
    });
  }
  const logoutAll = request.method === "POST" && path === "logout-all";
  const target = request.method === "DELETE" && path.match(/^sessions\/(dev_[\w-]{43})$/)?.[1];
  if (!logoutAll && !target) return rejected(404);
  if (!origin) return denied();
  const proof = z.strictObject(proofFields).safeParse(await readJson(request));
  if (!proof.success) return rejected();
  const signed = await app.auth.api.getSession({ headers: request.headers });
  if (!signed) return denied();
  if (!(await allowAttempts(app, request, "security", signed.user.id, 8))) return limited();
  return app.db.transaction(async (tx) => {
    const actor = await currentMember(tx, app, request.headers);
    if (!actor || !(await reauthenticate(tx, app, actor, proof.data))) return denied();
    const owner = actor.member.id;
    if (logoutAll) {
      await app.scoped(tx).api.revokeSessions({ headers: request.headers });
      await confirmRemoved(tx, owner);
      await retireIdentity(tx, app.settings.secret, owner);
      await selfEvent(tx, owner, "session.revoke-all");
      return reply(202, { ok: true, applicationLogout: "unconfirmed" });
    }
    const owned = await tx
      .select({ id: session.id, token: session.token })
      .from(session)
      .where(eq(session.userId, owner));
    const selected = owned.find((row) => deviceRef(app.settings.secret, row.id) === target);
    if (selected) {
      await retireGrants(tx, owner, selected.id);
      await app
        .scoped(tx)
        .api.revokeSession({ headers: request.headers, body: { token: selected.token } });
      await confirmRemoved(tx, owner, selected.id);
      await selfEvent(tx, owner, "session.revoke-self");
    }
    return new Response(null, {
      status: 204,
      headers: { "Cache-Control": "private, no-store", "x-seer-application-logout": "unconfirmed" },
    });
  });
}
