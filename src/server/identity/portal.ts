import { randomUUID } from "node:crypto";
import { and, count, desc, eq, sql } from "drizzle-orm";
import { z } from "zod";
import { withdraw } from "../access/revocation";
import { fault, record, referenceId, result } from "../admin/audit";
import { browserOrigin, isPrivate } from "../admin/ingress";
import { optionalObject, readJson } from "../body";
import { oauthClient, oauthConsent, passkey, user } from "../db/auth-schema";
import { portalFavorite, portalPreference } from "../db/portal-schema";
import { authorityAdmin, clientPolicy, grantVersion, operation, principal } from "../db/schema";
import { githubBound, isPlaceholderEmail } from "./address";
import { currentMember, type Identity, keyed, username } from "./common";
import { allowedConnections } from "./connection-policy";
import { recentEmail } from "./email-proof";
import { binding } from "./link-proof";
import { accountActivity } from "./portal-activity";
import { portalAccess } from "./portal-apps";
import { portalContext } from "./portal-context";
import { bindEmail } from "./portal-email";
import { eventDevice } from "./portal-events";
import { connections } from "./providers";
import { hasCredential, recentExternal } from "./security";
import { verificationStatus } from "./verification";

const profile = z
  .strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\p{C}]+$/u)
      .optional(),
    username: username.optional(),
    // A cropped 96px PNG only. No remote URLs or SVG content.
    avatar: z
      .string()
      .max(55000)
      .regex(/^data:image\/png;base64,iVBORw0KGgo[A-Za-z0-9+/]+={0,2}$/)
      .refine((value) => {
        const bytes = Buffer.from(value.slice(22), "base64");
        return (
          bytes.length >= 45 &&
          bytes.toString("ascii", 12, 16) === "IHDR" &&
          bytes.readUInt32BE(16) === 96 &&
          bytes.readUInt32BE(20) === 96 &&
          bytes.toString("ascii", bytes.length - 8, bytes.length - 4) === "IEND"
        );
      })
      .nullable()
      .optional(),
    loginAlerts: z.boolean().optional(),
  })
  .refine((fields) => Object.keys(fields).length > 0);
const favorite = z.strictObject({
  clientId: z.string().regex(/^[\w-]{1,128}$/),
  favorite: z.boolean(),
});
export async function portal(app: Identity, req: Request, path: string) {
  const requestId = referenceId();
  const fail = (status: number, code: string) => fault(status, code, requestId);
  const url = new URL(req.url);
  const activity = req.method === "GET" && path === "activity";
  if (!browserOrigin(app.settings, req) || (url.search && !activity))
    return fail(403, "access_denied");
  if (req.method === "POST" && path === "profile") return bindEmail(app, req);
  const star =
    req.method === "PATCH" && path === "apps" ? favorite.safeParse(await readJson(req)) : undefined;
  if (star && !star.success) return fail(400, "invalid_request");
  const input =
    req.method === "PATCH" && path === "profile"
      ? profile.safeParse(await readJson(req, 57344))
      : undefined;
  if (input && !input.success) return fail(400, "invalid_request");
  if (req.method === "DELETE") {
    const parsed = await optionalObject(req);
    if (!parsed || parsed.body !== undefined) return fail(400, "invalid_request");
  }
  return app.db.transaction(async (tx) => {
    const actor = await currentMember(tx, app, req.headers);
    if (!actor) return fail(401, "login_required");
    const { member, p, device } = actor;
    const userId = member.id;
    // Bind even same-version edits in stale tabs to this exact account and session.
    const context = portalContext(app.settings.secret, actor);
    const tag = (...scope: unknown[]) =>
      keyed(app.settings.secret, JSON.stringify([context, ...scope]));
    const profileVersion = (version: number) => tag("profile", version);
    const consentVersion = (
      id: string,
      clientId: string,
      version: number,
      updatedAt: Date | null,
    ) => tag("consent", id, clientId, version, updatedAt);
    const match = (value: string) => req.headers.get("if-match") === `"${value}"`;
    const privateNetwork = isPrivate(app.settings, req.headers);
    const preferences = async () => {
      const [pref] = await tx
        .select({ avatar: portalPreference.avatar, loginAlerts: portalPreference.loginAlerts })
        .from(portalPreference)
        .where(eq(portalPreference.userId, userId));
      return pref ?? { avatar: null, loginAlerts: false };
    };
    if (req.method === "GET" && path === "profile") {
      const [admin] = privateNetwork
        ? await tx.select().from(authorityAdmin).where(eq(authorityAdmin.userId, userId))
        : [];
      const [local, domain] = member.email.split("@");
      const password = await hasCredential(tx, userId);
      const github = await githubBound(tx, userId);
      const available = await allowedConnections(tx, app.settings);
      const recent = !password && (await recentExternal(tx, app, actor));
      const methods = await Promise.all(
        connections(app.settings)
          .filter((c) => c.adapter !== "qq" && c.providerId)
          .map(async (c) => ({
            id: c.id,
            label: c.label,
            bound: !!(await binding(tx, c.providerId, userId)),
            enabled: available.some((entry) => entry.id === c.id),
          })),
      );
      const [keys] = await tx
        .select({ n: count() })
        .from(passkey)
        .where(eq(passkey.userId, userId));
      const confirmed = member.emailVerified && !isPlaceholderEmail(member.email);
      return result(200, {
        name: member.name,
        username: member.username,
        email: confirmed ? `${local?.[0]}•••@${domain}` : "",
        createdAt: member.createdAt,
        ...(await preferences()),
        recentEmail: confirmed && !password && (await recentEmail(tx, app, actor)),
        password,
        github,
        passkeys: keys?.n ?? 0,
        githubAvailable: available.some((c) => c.id === "github"),
        connections: methods.filter((m) => m.bound || m.enabled),
        recentExternal: recent,
        recentGithub: github && recent,
        version: profileVersion(p.version),
        context,
        admin: !!admin,
        confirmed,
        mail: !!app.settings.mailer,
        changing: !!(p.emailChangeUntil && p.emailChangeUntil > new Date()),
        mfa: !!member.twoFactorEnabled,
        verification: await verificationStatus(tx, actor),
      });
    }
    if (activity) {
      const page = await accountActivity(tx, userId, url.searchParams);
      return page ? result(200, page) : fail(400, "invalid_request");
    }
    if (req.method === "PATCH" && input?.success && path === "profile") {
      if (!match(profileVersion(p.version))) return fail(412, "version_conflict");
      const { name, username: handle, avatar, loginAlerts } = input.data;
      if (loginAlerts && (!app.settings.mailer || !member.emailVerified))
        return fail(400, "invalid_request");
      if (name !== undefined || handle !== undefined) {
        try {
          // A savepoint turns a concurrent username claim into a recoverable conflict.
          await tx.transaction(async (edit) => {
            await edit
              .update(user)
              .set({ name, username: handle, displayUsername: handle })
              .where(eq(user.id, userId));
          });
        } catch (error) {
          if (
            handle &&
            error instanceof Error &&
            (error.cause as { code?: string })?.code === "23505"
          )
            return fail(409, "username_taken");
          throw error;
        }
      }
      if (avatar !== undefined || loginAlerts !== undefined) {
        const patch = { avatar, loginAlerts };
        await tx
          .insert(portalPreference)
          .values({ userId, ...patch })
          .onConflictDoUpdate({ target: portalPreference.userId, set: patch });
      }
      await eventDevice(tx, userId, device.userAgent, requestId);
      await tx
        .update(principal)
        .set({ version: p.version + 1 })
        .where(eq(principal.userId, userId));
      await record(
        tx,
        {
          actor: userId,
          target: userId,
          action: "profile.update",
          decision: "allowed",
          reason: "applied",
        },
        requestId,
      );
      return result(200, {
        version: profileVersion(p.version + 1),
        name: name ?? member.name,
        username: handle ?? member.username,
        ...(await preferences()),
      });
    }
    if (req.method === "GET" && path === "apps")
      return result(200, { items: await portalAccess(tx, app, actor, req.headers) });
    if (star?.success) {
      if (!match(context)) return fail(412, "version_conflict");
      const { clientId, favorite } = star.data;
      if (favorite) {
        if (!(await portalAccess(tx, app, actor, req.headers, clientId)).length)
          return fail(404, "not_found");
        await tx.insert(portalFavorite).values({ userId, clientId }).onConflictDoNothing();
      } else {
        await tx
          .delete(portalFavorite)
          .where(and(eq(portalFavorite.userId, userId), eq(portalFavorite.clientId, clientId)));
      }
      return result(200, { clientId, favorite });
    }
    const owner = eq(oauthConsent.userId, userId);
    if (req.method === "GET" && path === "consents") {
      const items = await tx
        .select({
          id: oauthConsent.id,
          clientId: oauthConsent.clientId,
          name: oauthClient.name,
          uris: oauthClient.redirectUris,
          scopes: oauthConsent.scopes,
          application: clientPolicy.application,
          updatedAt: oauthConsent.updatedAt,
          version: sql<number>`coalesce(${grantVersion.version},1)`,
        })
        .from(oauthConsent)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
        .leftJoin(clientPolicy, eq(clientPolicy.clientId, oauthConsent.clientId))
        .leftJoin(
          grantVersion,
          and(eq(grantVersion.userId, userId), eq(grantVersion.clientId, oauthConsent.clientId)),
        )
        .where(owner)
        .orderBy(desc(oauthConsent.updatedAt));
      return result(200, {
        items: items.map(({ id, uris, ...item }) => ({
          ...item,
          host: uris[0] ? (URL.parse(uris[0])?.host ?? null) : null,
          version: consentVersion(id, item.clientId, item.version, item.updatedAt),
        })),
      });
    }
    const target = path.match(/^consents\/([\w-]{1,128})$/)?.[1];
    if (req.method === "DELETE" && target) {
      const key = req.headers.get("idempotency-key");
      if (!key || !/^[-\w]{16,128}$/.test(key)) return fail(400, "invalid_key");
      const presented = req.headers.get("if-match");
      const keyHash = keyed(app.settings.secret, `command.${key}`);
      const inputHash = keyed(
        app.settings.secret,
        JSON.stringify(["withdraw", context, target, presented]),
      );
      const [old] = await tx
        .select()
        .from(operation)
        .where(and(eq(operation.userId, userId), eq(operation.keyHash, keyHash)));
      if (old)
        return old.inputHash === inputHash && old.result
          ? result(202, old.result)
          : fail(409, "idempotency_conflict");
      const [grant] = await tx
        .select()
        .from(grantVersion)
        .where(and(eq(grantVersion.clientId, target), eq(grantVersion.userId, userId)));
      const version = grant?.version ?? 1;
      const [consent] = await tx
        .select({ id: oauthConsent.id, updatedAt: oauthConsent.updatedAt })
        .from(oauthConsent)
        .where(and(owner, eq(oauthConsent.clientId, target)))
        .for("update");
      if (!consent) return fail(404, "not_found");
      if (!match(consentVersion(consent.id, target, version, consent.updatedAt)))
        return fail(412, "version_conflict");
      const id = randomUUID(),
        action = "consent.withdraw";
      await tx.execute(sql`select set_config('seer.operation_id', ${id}, true)`);
      await withdraw(tx, userId, target);
      await eventDevice(tx, userId, device.userAgent, requestId);
      const answer = { operationId: id, requestId, applicationLogout: "unconfirmed" };
      await tx.insert(operation).values({
        id,
        userId,
        keyHash,
        inputHash,
        scope: "self",
        action,
        target,
        targetVersion: version,
        state: "done",
        status: 202,
        result: answer,
        expiresAt: new Date(Date.now() + 86400000),
      });
      await record(
        tx,
        { actor: userId, target, action, operationId: id, decision: "allowed", reason: "applied" },
        requestId,
      );
      return result(202, answer);
    }
    return fail(404, "not_found");
  });
}
