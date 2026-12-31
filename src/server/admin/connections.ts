import { eq } from "drizzle-orm";
import { z } from "zod";
import { oauthClient } from "../db/auth-schema";
import { clientPolicy } from "../db/schema";
import {
  connectionImpact,
  readConnectionPolicy,
  writeConnectionPolicy,
} from "../identity/connection-policy";
import { connectionId } from "../identity/link-proof";
import { connections } from "../identity/providers";
import { fault, result } from "./audit";
import { command } from "./commands";
import { revisionFor, startTest, testStatus } from "./connection-test";
import type { Acting } from "./session";

const target = z.strictObject({ id: connectionId, revision: z.string().regex(/^[\w-]{43}$/) });
const clients = z
  .array(z.string().regex(/^[\w-]{1,128}$/))
  .max(256)
  .refine((ids) => new Set(ids).size === ids.length);
const change = target.extend({
  mode: z.enum(["active", "planned", "emergency"]),
  allowed: clients.nullable(),
  excluded: clients,
});
export async function manageConnections(ctx: Acting, path: string, body: unknown) {
  const { req, tx, app, requestId } = ctx;
  const { settings } = app;
  const fail = (code: string, status = 400) => fault(status, code, requestId);
  if (new URL(req.url).search) return fail("invalid_query");
  const catalog = connections(settings);
  if (req.method === "GET" && path === "connections" && body === undefined) {
    const items = [];
    for (const c of catalog) {
      const policy = await readConnectionPolicy(tx, settings, c.id);
      const impact = await connectionImpact(tx, settings, c.id);
      const test = await testStatus(ctx, c);
      items.push({
        id: c.id,
        label: c.label,
        status: c.status,
        revision: revisionFor(app, c),
        mode: policy.enabled
          ? "active"
          : policy.emergency
            ? "emergency"
            : policy.version === 1
              ? "disabled"
              : "planned",
        enabled: policy.enabled,
        version: policy.version,
        allowed: policy.clients,
        excluded: policy.disabledClients,
        callback: `${settings.origin}/api/v1/identity/${c.id}/callback`,
        tested: test === "passed",
        test,
        affected: impact.bindings,
        dependent: impact.orphans,
        sessions: impact.sessions,
        unknown: impact.unknown,
      });
    }
    const applications = await tx
      .select({ clientId: oauthClient.clientId, name: oauthClient.name })
      .from(oauthClient)
      .innerJoin(clientPolicy, eq(oauthClient.clientId, clientPolicy.clientId))
      .orderBy(oauthClient.name);
    return result(200, { items, clients: applications });
  }
  if (path === "connections/test" && req.method === "POST") {
    const parsed = target.safeParse(body);
    if (!parsed.success) return fail("invalid_request");
    const c = catalog.find((c) => c.id === parsed.data.id);
    if (!c?.provider || c.status !== "ready" || revisionFor(app, c) !== parsed.data.revision)
      return fail("version_conflict", 412);
    return startTest(ctx, c);
  }
  if (req.method !== "PUT" || path !== "connections") return fail("invalid_request", 405);
  const parsed = change.safeParse(body);
  if (!parsed.success) return fail("invalid_request");
  const { id, revision, mode, allowed, excluded } = parsed.data;
  return command(ctx, body, async () => {
    const c = catalog.find((c) => c.id === id && c.adapter !== "qq");
    if (!c || revisionFor(app, c) !== revision) return fail("version_conflict", 412);
    const current = await readConnectionPolicy(tx, settings, id);
    const enabled = mode === "active";
    if (enabled && !current.enabled && (await testStatus(ctx, c)) !== "passed")
      return fail("test_required", 409);
    if (mode === "planned" && (await connectionImpact(tx, settings, id)).orphans)
      return fail("would_orphan", 409);
    return {
      action: `connection.${mode}`,
      target: id,
      version: current.version,
      requireNewCode: true,
      async perform() {
        const updated = await writeConnectionPolicy(
          tx,
          settings,
          { id, enabled, clients: allowed, disabledClients: excluded, version: current.version },
          mode === "emergency",
        );
        if (typeof updated === "string") throw new PolicyError(updated);
        return { status: 200, data: { version: updated.version } };
      },
    };
  });
}
export class PolicyError extends Error {}
