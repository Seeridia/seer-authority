import { randomUUID } from "node:crypto";
import { and, eq, inArray, ne, sql } from "drizzle-orm";
import { z } from "zod";
import { alignRegistration, bookSchema } from "../../lib/policy";
import { retire } from "../access/revocation";
import { published } from "../access/rules";
import { oauthClient } from "../db/auth-schema";
import { clientPolicy, directoryGroup, operation, publishedAccess } from "../db/schema";
import type { ManagementContext as Acting } from "../management/context";
import { fault } from "./audit";
import {
  approvedClient,
  type ClientPolicy,
  createClient,
  registeredPolicy,
  registrationHash,
  registrationLimits,
  restrictedRegistration,
  updateClient,
} from "./catalog";
import { clientFields, protocolFields, validProtocol } from "./client-record";
import type { Plan } from "./commands";

const icon = z.string().refine((value) => {
  if (value.length !== 5464) return false;
  const pixels = Buffer.from(value, "base64");
  return pixels.length === 4096 && pixels.toString("base64") === value;
});
const registrationInput = createClient.extend({ iconPixels: icon.optional() });
const iconUpdate = z.strictObject({ iconPixels: icon.nullable() });

export async function clientChange(
  ctx: Acting,
  path: string,
  body: unknown,
): Promise<Plan | Response> {
  const { tx, req, requestId } = ctx;
  const apps = ctx.app.settings.catalog ?? {};
  const restricted = restrictedRegistration();
  const consoleRequest = !!ctx.device && !("token" in ctx);
  // Management writes are serialized by withAdmin's transaction lock.
  const occupied = async (uri: string, id?: string) => {
    const [other] = await tx
      .select({ id: oauthClient.clientId })
      .from(oauthClient)
      .where(
        and(
          sql`${uri} = ANY(${oauthClient.redirectUris})`,
          id ? ne(oauthClient.clientId, id) : undefined,
        ),
      )
      .limit(1);
    return !!other;
  };
  async function groupExists(group: string | null) {
    if (!group) return true;
    const [row] = await tx
      .select({ key: directoryGroup.key })
      .from(directoryGroup)
      .where(eq(directoryGroup.key, group))
      .for("share");
    return !!row;
  }
  const invalid = () => fault(400, "invalid_client_policy", requestId);
  const hidden = () => fault(404, "not_found", requestId);
  if (path === "clients" && req.method === "POST") {
    const input = registrationInput.safeParse(body);
    if (!input.success) return invalid();
    const { name, application, environment, redirectUris, scopes, iconPixels } = input.data;
    const pinned = Object.hasOwn(apps, application);
    if (iconPixels !== undefined && (!consoleRequest || restricted || pinned)) return invalid();
    if (
      restricted &&
      (environment !== registrationLimits.environment ||
        !Object.keys(apps).length ||
        (!pinned && !consoleRequest))
    )
      return invalid();
    const policy: ClientPolicy | undefined = pinned
      ? approvedClient(apps, application, redirectUris, scopes)
      : restricted
        ? registrationLimits.policy
        : (input.data.policy ?? { purpose: "reader", group: null, private: false, listed: false });
    if (
      !policy ||
      ((pinned || restricted) && input.data.policy) ||
      (policy.purpose === "reader" && scopes.includes("groups")) ||
      (!pinned && Object.values(apps).some((a) => a.callbacks.includes(redirectUris[0]))) ||
      !(await groupExists(policy.group))
    )
      return invalid();
    const uri = `${new URL(redirectUris[0]).origin}/`;
    if (
      (restricted && (await tx.$count(clientPolicy, eq(clientPolicy.application, application)))) ||
      (await occupied(redirectUris[0]))
    )
      return fault(409, "client_exists", requestId);
    const clientId = `seer_${randomUUID().replaceAll("-", "")}`;
    const { version, book } = await published(tx);
    book.apps.push({
      clientId,
      fallback: false,
      privateNetwork: policy.private,
      mfa: policy.purpose !== "reader",
      order: [],
      origins: [],
      minutes: policy.purpose === "reader" ? 480 : 30,
    });
    if (!bookSchema.safeParse(book).success) return fault(409, "policy_limit", requestId);
    return {
      action: "client.create",
      target: application,
      requireNewCode: restricted && !pinned,
      perform: async () => {
        await tx.insert(oauthClient).values({
          id: randomUUID(),
          clientId,
          disabled: true,
          enableEndSession: true,
          applicationType: "web",
          grantTypes: ["authorization_code"],
          responseTypes: ["code"],
          requirePKCE: true,
          tokenEndpointAuthMethod: "client_secret_basic",
          skipConsent: false,
          name,
          redirectUris,
          uri,
          postLogoutRedirectUris: [uri],
          scopes,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
        await tx.insert(clientPolicy).values({
          clientId,
          purpose: policy.purpose,
          requiredGroup: policy.group,
          requiresPrivate: policy.private,
          application,
          environment,
          iconPixels,
          listed: policy.listed,
          registration: pinned
            ? null
            : registrationHash({
                ...policy,
                id: clientId,
                application,
                environment,
                redirectUris,
                scopes,
              }),
          delivery: "pending",
        });
        await tx
          .insert(publishedAccess)
          .values({ version: version + 1, actor: ctx.userId, document: book });
        return {
          status: 201,
          pending: true,
          data: { clientId, version: 1, enabled: false, delivery: "pending" },
        };
      },
    };
  }
  const route = path.match(/^clients\/([\w-]{1,128})(\/rotate-secret)?$/);
  const id = route?.[1];
  const rotate = !!route?.[2];
  if (!id || req.method !== (rotate ? "POST" : "PATCH")) return hidden();
  const where = eq(clientPolicy.clientId, id);
  const [current] = await tx
    .select({ ...clientFields, ...protocolFields })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
    .where(where)
    .for("update");
  if (!current?.application) return hidden();
  const { version } = current;
  if (!rotate && body && typeof body === "object" && "iconPixels" in body) {
    if (!consoleRequest) return hidden();
    const input = iconUpdate.safeParse(body);
    if (!input.success) return invalid();
    const pixels = input.data.iconPixels;
    if (current.delivery === "pending") return fault(409, "delivery_pending", requestId);
    const [previous] = await tx
      .select({ pixels: clientPolicy.iconPixels })
      .from(clientPolicy)
      .where(where);
    if (!previous || previous.pixels === pixels) return invalid();
    return {
      action: "client.icon",
      target: id,
      version,
      perform: async () => {
        await tx.update(clientPolicy).set({ iconPixels: pixels }).where(where);
        return { status: 200, data: { version: version + 1 } };
      },
    };
  }
  const pending = await tx
    .select({ id: operation.id })
    .from(operation)
    .where(
      and(
        eq(operation.target, id),
        eq(operation.action, "client.rotate"),
        inArray(operation.state, ["pending", "unknown"]),
      ),
    )
    .limit(1);
  if (rotate) {
    if (body !== undefined || !registeredPolicy(apps, current)) return invalid();
    if (pending.length || current.delivery === "pending")
      return fault(409, "delivery_pending", requestId);
    return {
      action: "client.rotate",
      target: id,
      version,
      perform: async () => {
        await tx.update(clientPolicy).set({ delivery: "pending" }).where(where);
        return {
          status: 202,
          pending: true,
          data: { clientId: id, version: version + 1, delivery: "pending" },
        };
      },
    };
  }
  const input = updateClient.safeParse(body);
  if (!input.success) return invalid();
  const stop =
    current.enabled && input.data.enabled === false && Object.keys(input.data).length === 1;
  // Keep the emergency stop available. All configuration edits wait for
  // reconciliation and a stop invalidates the approval revision.
  if (current.delivery !== "ready" && !stop) return fault(409, "delivery_pending", requestId);
  const { name, redirectUris, scopes, enabled } = { ...current, ...input.data };
  if (enabled === undefined) return invalid();
  let updates: Partial<typeof oauthClient.$inferInsert> = {};
  let changes: Partial<typeof clientPolicy.$inferInsert> = {};
  if (!stop) {
    const existing = registeredPolicy(apps, current);
    if (!name || !redirectUris?.[0] || !scopes || !existing) return invalid();
    const policy = input.data.policy ?? existing;
    const pinned = current.registration === null;
    // Manifest clients cannot be converted into self-managed ones. A strict
    // client must never be repurposed as a less privileged login channel.
    if (
      ((pinned || restricted) && input.data.policy) ||
      (restricted &&
        !pinned &&
        !consoleRequest &&
        (input.data.redirectUris || input.data.scopes)) ||
      (existing.purpose === "admin" && policy.purpose !== "admin") ||
      (existing.private && !policy.private) ||
      !(await groupExists(policy.group))
    )
      return invalid();
    const registration = pinned
      ? null
      : registrationHash({
          ...policy,
          id,
          application: current.application,
          environment: current.environment,
          redirectUris,
          scopes,
        });
    if (!registeredPolicy(apps, { ...current, ...policy, redirectUris, scopes, registration }))
      return invalid();
    if (await occupied(redirectUris[0], id)) return fault(409, "client_exists", requestId);
    if (enabled && !validProtocol({ ...current, purpose: policy.purpose })) return invalid();
    changes = {
      registration,
      purpose: policy.purpose,
      requiredGroup: policy.group,
      requiresPrivate: policy.private,
      listed: policy.listed,
    };
    const uri = `${new URL(redirectUris[0]).origin}/`;
    updates = { name, redirectUris, uri, postLogoutRedirectUris: [uri], scopes };
  }
  return {
    action: "client.update",
    target: id,
    version,
    requireNewCode:
      !stop &&
      (input.data.policy !== undefined ||
        JSON.stringify(redirectUris) !== JSON.stringify(current.redirectUris) ||
        JSON.stringify(scopes) !== JSON.stringify(current.scopes)),
    perform: async () => {
      await tx
        .update(clientPolicy)
        .set({ ...changes, enabled, version: sql`${clientPolicy.version} + 1` })
        .where(where);
      await tx
        .update(oauthClient)
        .set({
          ...updates,
          disabled: !enabled,
          updatedAt: new Date(),
        })
        .where(eq(oauthClient.clientId, id));
      const [verified] = await tx
        .select(clientFields)
        .from(clientPolicy)
        .innerJoin(oauthClient, eq(oauthClient.clientId, clientPolicy.clientId))
        .where(
          and(
            where,
            ne(oauthClient.disabled, clientPolicy.enabled),
            sql`${clientPolicy.revision} = ${version + 1}`,
          ),
        );
      if (
        !verified ||
        (!stop &&
          (!registeredPolicy(apps, verified) ||
            verified.redirectUris[0] !== redirectUris[0] ||
            verified.scopes?.join(" ") !== scopes?.join(" ")))
      )
        throw new Error("Client check failed");
      if (!stop) {
        const { version: previous, book } = await published(tx);
        const binding = book.apps.find((b) => b.clientId === id);
        if (binding) {
          const next = alignRegistration(
            binding,
            verified.purpose !== "reader",
            verified.private,
            verified.redirectUris,
          );
          if (JSON.stringify(next) !== JSON.stringify(binding)) {
            Object.assign(binding, next);
            await tx.insert(publishedAccess).values({
              version: previous + 1,
              actor: ctx.userId,
              document: bookSchema.parse(book),
            });
          }
        }
      }
      await retire(tx, { clientId: id });
      return { status: 200, data: { version: version + 1, enabled } };
    },
  };
}
