import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import type { Pool } from "pg";
import { z } from "zod";
import { type Catalog, catalog, catalogApp, registeredPolicy } from "../admin/catalog";
import { clientFields, protocolFields, validProtocol } from "../admin/client-record";
import { connect } from "../db";
import { oauthClient } from "../db/auth-schema";
import { clientPolicy } from "../db/schema";

export const hash = (value: string) => createHash("sha256").update(value, "utf8").digest("hex");
export const statusReport = z.strictObject({
  status: z.literal("ready"),
  portal: z.enum(["overview", "apps", "security"]),
  issuerFingerprint: z.string().regex(/^[a-f0-9]{64}$/),
  clients: z.array(
    z.strictObject({
      application: catalogApp,
      environment: catalogApp,
      enabled: z.boolean(),
      active: z.boolean(),
      configured: z.boolean(),
      fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
    }),
  ),
  unregistered: z.int().nonnegative(),
});

export async function readback(
  pool: Pool,
  issuer: string,
  portal: "overview" | "security" | "apps",
  apps: Catalog = catalog(),
) {
  const rows = await connect(pool)
    .select({
      ...clientFields,
      ...protocolFields,
      disabled: oauthClient.disabled,
    })
    .from(oauthClient)
    .leftJoin(clientPolicy, eq(oauthClient.clientId, clientPolicy.clientId));
  let unregistered = 0;
  const clients = [];
  for (const row of rows) {
    const application = catalogApp.safeParse(row.application);
    const environment = catalogApp.safeParse(row.environment);
    if (!application.success || !environment.success) {
      if (row.enabled || row.disabled !== true) unregistered++;
      continue;
    }
    const policy = registeredPolicy(apps, row);
    const enabled = row.enabled === true || row.disabled !== true;
    const configured = !!(policy && row.name && validProtocol(row));
    const active = configured && row.enabled === true && row.disabled === false;
    // Only state, logical keys and a digest cross the management boundary.
    const fingerprint = hash(JSON.stringify([issuer, row]));
    clients.push({
      application: application.data,
      environment: environment.data,
      enabled,
      active,
      configured,
      fingerprint,
    });
  }
  clients.sort(
    (a, b) =>
      a.application.localeCompare(b.application) ||
      a.environment.localeCompare(b.environment) ||
      a.fingerprint.localeCompare(b.fingerprint),
  );
  return statusReport.parse({
    status: "ready",
    portal,
    issuerFingerprint: hash(issuer),
    clients,
    unregistered,
  });
}
