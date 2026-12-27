import { and, eq, gt, isNotNull, isNull, ne, or, sql } from "drizzle-orm";
import { z } from "zod";
import { published } from "../access/rules";
import { accessChange, closeClientSessions } from "../admin/access";
import { fault } from "../admin/audit";
import { clientChange } from "../admin/clients";
import type { Plan } from "../admin/commands";
import { directoryChange } from "../admin/directory";
import { oauthClient } from "../db/auth-schema";
import {
  accessTests,
  authorityAdmin,
  clientPolicy,
  outbox,
  personalToken,
  principal,
  publishedAccess,
} from "../db/schema";
import { planVerificationSettings } from "../identity/verification-settings";
import type { Access } from "./context";
import { policyPlan } from "./policies";
import type { Route } from "./routes";

const settings = z.strictObject({ defaultMethod: z.enum(["otp", "securityKey"]) });
async function hasTokenReference({ tx }: Access, id: string) {
  // Removed administrators and superseded security versions cannot revive
  // their grants. Paused tokens, on the other hand, can still be resumed.
  const [ref] = await tx
    .select({ id: personalToken.id })
    .from(personalToken)
    .innerJoin(
      authorityAdmin,
      and(
        eq(authorityAdmin.userId, personalToken.userId),
        eq(authorityAdmin.revision, personalToken.roleRevision),
      ),
    )
    .innerJoin(
      principal,
      and(
        eq(principal.userId, personalToken.userId),
        eq(principal.securityVersion, personalToken.securityVersion),
      ),
    )
    .where(
      and(
        ne(personalToken.state, "revoked"),
        isNotNull(personalToken.digest),
        or(isNull(personalToken.expiresAt), gt(personalToken.expiresAt, new Date())),
        sql`${personalToken.apps} @> ${JSON.stringify([id])}::jsonb`,
      ),
    )
    .limit(1);
  return !!ref;
}

async function removeApp(ctx: Access, id: string): Promise<Plan | Response> {
  const { tx, requestId } = ctx;
  const [row] = await tx
    .select()
    .from(clientPolicy)
    .where(eq(clientPolicy.clientId, id))
    .for("update");
  if (!row?.application) return fault(404, "not_found", requestId);
  if (row.enabled || row.delivery !== "ready") return fault(409, "app_not_retired", requestId);
  const { book, version } = await published(tx);
  const [suite] = await tx.select().from(accessTests).where(eq(accessTests.key, "suite"));
  const binding = book.apps.find((x) => x.clientId === id);
  if (
    binding?.order.length ||
    binding?.origins.length ||
    (await hasTokenReference(ctx, id)) ||
    suite?.cases.some((t) => t.clientId === id) ||
    (await tx.$count(outbox, and(eq(outbox.clientId, id), ne(outbox.state, "sent"))))
  )
    return fault(409, "app_in_use", requestId);
  return {
    action: "client.delete",
    target: id,
    version: row.revision,
    requireNewCode: true,
    perform: async () => {
      const next = { ...book, apps: book.apps.filter((b) => b.clientId !== id) };
      if (binding)
        await tx
          .insert(publishedAccess)
          .values({ version: version + 1, document: next, actor: ctx.userId });
      const [gone] = await tx
        .delete(oauthClient)
        .where(eq(oauthClient.clientId, id))
        .returning({ id: oauthClient.clientId });
      if (!gone) throw new Error("Application already removed");
      return { status: 200, data: { id, deleted: true } };
    },
  };
}

export async function prepare(
  ctx: Access,
  route: Route,
  path: string,
  body: unknown,
): Promise<Plan | Response> {
  const invalid = () => fault(400, "invalid_request", ctx.requestId);
  if (route.id === "rotateAppSecret") return clientChange(ctx, "clients" + path.slice(4), body);
  if (route.id === "revokeAppSession") {
    const [, client, , session] = path.split("/");
    return client && session && body === undefined
      ? closeClientSessions(ctx, client, session)
      : invalid();
  }
  if (route.id === "updateAppOrigins") {
    const parsed = z
      .strictObject({
        origins: z.array(z.string().max(512)).max(8),
        testVersion: z.number().int().positive(),
      })
      .safeParse(body);
    if (!parsed.success) return invalid();
    const client = path.split("/")[1];
    const { book } = await published(ctx.tx);
    const target = book.apps.find((a) => a.clientId === client);
    if (!target || !client) return fault(404, "not_found", ctx.requestId);
    // Only this binding can change. Reuse registration, regression and publication validation.
    const apps = book.apps.map((a) => (a === target ? { ...a, origins: parsed.data.origins } : a));
    const plan = await accessChange(
      ctx,
      { book: { ...book, apps }, testVersion: parsed.data.testVersion },
      false,
    );
    if (plan instanceof Response) return plan;
    return { ...plan, action: "client.origins", target: client };
  }
  if (route.id === "deleteApp")
    return body === undefined ? removeApp(ctx, path.slice(5)) : invalid();
  if (route.id === "createApp" || route.id === "updateApp")
    return clientChange(ctx, "clients" + path.slice(4), body);
  if (route.id === "publishPolicies" || route.id === "updateTests")
    return policyPlan(ctx, body, route.id === "updateTests");
  if (route.id === "updateSettings") {
    const data = settings.safeParse(body);
    if (!data.success) return invalid();
    const plan = await planVerificationSettings(
      ctx.tx,
      data.data.defaultMethod === "otp" ? "OTP" : "SecurityKey",
    );
    return {
      ...plan,
      perform: async (id) => {
        const outcome = await plan.perform(id);
        return {
          ...outcome,
          data: { defaultMethod: data.data.defaultMethod, version: outcome.data?.version },
        };
      },
    };
  }
  if (path.startsWith("groups") || path.startsWith("users/"))
    return directoryChange(ctx, path, body);
  return invalid();
}
