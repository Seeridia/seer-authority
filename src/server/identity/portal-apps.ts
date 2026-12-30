import { and, eq, inArray, max, sql } from "drizzle-orm";
import { eligible, type Tx } from "../access/eligibility";
import { registeredPolicy, restrictedRegistration } from "../admin/catalog";
import { clientFields } from "../admin/client-record";
import { isPrivate } from "../admin/ingress";
import { oauthAccessToken, oauthClient, oauthConsent } from "../db/auth-schema";
import { portalFavorite } from "../db/portal-schema";
import { clientPolicy, pending } from "../db/schema";
import type { Device, Identity } from "./common";

// A shortcut is never a session. Only a registered, listed callback can
// supply a destination. The application starts its own authorization flow.
export async function portalAccess(
  tx: Tx,
  app: Identity,
  actor: Device,
  headers: Headers,
  only?: string,
) {
  const userId = actor.member.id;
  const apps = app.settings.catalog ?? {};
  // Restricted installations count issuance, even after logout retires the flow.
  const usage = restrictedRegistration() ? oauthAccessToken : pending;
  const recent = tx
    .select({
      clientId: usage.clientId,
      used: max(usage.createdAt).as("last_used"),
    })
    .from(usage)
    .where(
      and(
        eq(usage.userId, userId),
        usage === pending ? inArray(pending.state, ["redeemed", "admitted"]) : undefined,
      ),
    )
    .groupBy(usage.clientId)
    .as("recent");
  const consent = tx
    .select({
      clientId: oauthConsent.clientId,
      approved: max(oauthConsent.updatedAt).as("approved"),
    })
    .from(oauthConsent)
    .where(eq(oauthConsent.userId, userId))
    .groupBy(oauthConsent.clientId)
    .as("approved_clients");
  const rows = await tx
    .select({
      ...clientFields,
      iconPixels: clientPolicy.iconPixels,
      favorite: portalFavorite.clientId,
      used: recent.used,
    })
    .from(clientPolicy)
    .innerJoin(oauthClient, eq(clientPolicy.clientId, oauthClient.clientId))
    .leftJoin(recent, eq(recent.clientId, clientPolicy.clientId))
    .leftJoin(consent, eq(consent.clientId, clientPolicy.clientId))
    .leftJoin(
      portalFavorite,
      and(eq(portalFavorite.userId, userId), eq(portalFavorite.clientId, clientPolicy.clientId)),
    )
    .where(only ? eq(clientPolicy.clientId, only) : undefined)
    .orderBy(
      sql`${recent.used} DESC NULLS LAST`,
      sql`${consent.approved} DESC NULLS LAST`,
      oauthClient.name,
      clientPolicy.clientId,
    );
  const items = [];
  for (const row of rows) {
    const config = registeredPolicy(apps, row);
    if (
      !config?.listed ||
      !row.application ||
      !row.environment ||
      !row.name ||
      !row.redirectUris[0]
    )
      continue;
    const access = await eligible(
      tx,
      { userId, clientId: row.id, sessionId: actor.device.id },
      undefined,
      apps,
    );
    if (!access) continue;
    const blocked = access.privateRequired && !isPrivate(app.settings, headers);
    const entry = new URL(row.redirectUris[0]);
    entry.pathname = config.entryPath ?? "/";
    items.push({
      id: row.id,
      application: row.application,
      environment: row.environment,
      name: row.name,
      ...(row.iconPixels ? { iconPixels: row.iconPixels } : {}),
      favorite: !!row.favorite,
      lastUsedAt: row.used,
      privateRequired: access.privateRequired,
      proofRequired: access.proofRequired,
      status: blocked ? "private" : access.proofRequired ? "verification" : "available",
      entry: blocked ? null : entry.href,
    });
  }
  return items;
}
