import { randomUUID } from "node:crypto";
import { and, count, desc, eq, max, sql } from "drizzle-orm";
import { z } from "zod";
import { eligible } from "../access/eligibility";
import { withdraw } from "../access/revocation";
import { fault, record, referenceId, result } from "../admin/audit";
import { registeredPolicy } from "../admin/catalog";
import { clientFields } from "../admin/client-record";
import { browserOrigin, isPrivate } from "../admin/ingress";
import { optionalObject, readJson } from "../body";
import { oauthClient, oauthConsent, passkey, user } from "../db/auth-schema";
import { authorityAdmin, clientPolicy, grantVersion, operation, principal } from "../db/schema";
import { githubBound, isPlaceholderEmail } from "./address";
import { currentMember, type Identity, keyed, username } from "./common";
import { accountActivity } from "./portal-activity";
import { hasCredential, recentGithub } from "./security";

const profile = z.union([
  z.strictObject({
    name: z
      .string()
      .trim()
      .min(1)
      .max(60)
      .regex(/^[^\p{C}]+$/u),
  }),
  z.strictObject({ username }),
]);
export async function portal(app: Identity, req: Request, path: string) {
  const requestId = referenceId();
  const fail = (status: number, code: string) => fault(status, code, requestId);
  const url = new URL(req.url);
  const activity = req.method === "GET" && path === "activity";
  if (!browserOrigin(app.settings, req) || (url.search && !activity))
    return fail(403, "access_denied");
  const input = req.method === "PATCH" ? profile.safeParse(await readJson(req)) : undefined;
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
    const context = keyed(app.settings.secret, JSON.stringify(["portal", userId, device.id]));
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
    const policy = app.settings.catalog ?? {};
    if (req.method === "GET" && path === "profile") {
      const [admin] = privateNetwork
        ? await tx.select().from(authorityAdmin).where(eq(authorityAdmin.userId, userId))
        : [];
      const [local, domain] = member.email.split("@");
      const password = await hasCredential(tx, userId);
      const github = await githubBound(tx, userId);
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
        avatar: null,
        password,
        github,
        passkeys: keys?.n ?? 0,
        githubAvailable: !!app.settings.github,
        recentGithub: github && !password && (await recentGithub(tx, app, actor)),
        version: profileVersion(p.version),
        context,
        admin: !!admin,
        confirmed,
        mail: !!app.settings.mailer,
        changing: !!(p.emailChangeUntil && p.emailChangeUntil > new Date()),
        mfa: !!member.twoFactorEnabled,
      });
    }
    if (activity) {
      const page = await accountActivity(tx, userId, url.searchParams);
      return page ? result(200, page) : fail(400, "invalid_request");
    }
    if (req.method === "PATCH" && input?.success && path === "profile") {
      if (!match(profileVersion(p.version))) return fail(412, "version_conflict");
      const changes =
        "username" in input.data
          ? { ...input.data, displayUsername: input.data.username }
          : input.data;
      try {
        // A nested transaction makes a simultaneous username claim a recoverable conflict.
        await tx.transaction(async (edit) => {
          await edit.update(user).set(changes).where(eq(user.id, userId));
        });
      } catch (err) {
        const cause =
          err instanceof Error ? (err.cause as { code?: string } | undefined) : undefined;
        if ("username" in changes && cause?.code === "23505") return fail(409, "username_taken");
        throw err;
      }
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
        name: "name" in changes ? changes.name : member.name,
        username: "username" in changes ? changes.username : member.username,
      });
    }
    if (req.method === "GET" && path === "apps") {
      // Prioritize this member's recently approved apps. Multiple scopes for
      // one client still use a single shortcut, and never confer eligibility.
      const recent = tx
        .select({
          clientId: oauthConsent.clientId,
          approved: max(oauthConsent.updatedAt).as("approved"),
        })
        .from(oauthConsent)
        .where(eq(oauthConsent.userId, userId))
        .groupBy(oauthConsent.clientId)
        .as("recent");
      const rows = await tx
        .select({
          ...clientFields,
        })
        .from(clientPolicy)
        .innerJoin(oauthClient, eq(clientPolicy.clientId, oauthClient.clientId))
        .leftJoin(recent, eq(recent.clientId, clientPolicy.clientId))
        .orderBy(sql`${recent.approved} DESC NULLS LAST`, oauthClient.name, clientPolicy.clientId);
      const items = [];
      for (const row of rows) {
        const config = registeredPolicy(policy, row);
        if (
          !config?.listed ||
          !row.name ||
          !row.redirectUris[0] ||
          (config.private && !privateNetwork)
        )
          continue;
        const access = await eligible(
          tx,
          {
            userId,
            clientId: row.id,
            sessionId: device.id,
          },
          undefined,
          policy,
        );
        if (!access) continue;
        items.push({
          id: row.id,
          name: row.name,
          entry: new URL("/", row.redirectUris[0]).href,
          status: "available",
          application: row.application,
          environment: row.environment,
          private: config.private,
          requiresMfa: config.purpose === "admin",
        });
      }
      return result(200, { items });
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
          updatedAt: oauthConsent.updatedAt,
          version: sql<number>`coalesce(${grantVersion.version},1)`,
        })
        .from(oauthConsent)
        .innerJoin(oauthClient, eq(oauthClient.clientId, oauthConsent.clientId))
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
