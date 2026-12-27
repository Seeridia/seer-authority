import { and, desc, eq, sql } from "drizzle-orm";
import {
  type Application,
  type Book,
  bookSchema,
  confirmed,
  decide,
  emptyBook,
} from "../../lib/policy";
import type { Database } from "../db";
import { type clientPolicy, membership, publishedAccess } from "../db/schema";

export async function published(db: Database) {
  const [row] = await db
    .select()
    .from(publishedAccess)
    .orderBy(desc(publishedAccess.version))
    .limit(1);
  return {
    version: row?.version ?? 1,
    book: row ? bookSchema.parse(row.document) : emptyBook(),
  };
}
export async function privateRequired(db: Database, clientId: string) {
  return (await published(db)).book.apps.some((x) => x.clientId === clientId && x.privateNetwork);
}
export async function registeredFrame(db: Database, clientId: string, origin: string) {
  return (await published(db)).book.apps.some(
    (x) => x.clientId === clientId && x.origins.includes(origin),
  );
}
export type AppRow = typeof clientPolicy.$inferSelect;
export function application(row: AppRow, name = "", redirects: string[] = []): Application {
  return {
    id: row.clientId,
    name: name || row.application || row.clientId,
    group: row.requiredGroup,
    managed: row.purpose !== "reader",
    private: row.requiresPrivate,
    enabled: row.enabled,
    redirects,
  };
}
// A single database clock for directory reads, policy simulation and live access.
export const activeMembership = sql`(${membership.expiresAt} is null or ${membership.expiresAt} > statement_timestamp())`;
export async function groupsOf(tx: Database, userId: string) {
  return (
    await tx
      .select({ key: membership.group })
      .from(membership)
      .where(and(eq(membership.userId, userId), activeMembership))
  ).map((x) => x.key);
}
export function membershipAllows(book: Book, app: Application, id: string, groups: string[]) {
  return (
    decide(
      book,
      app,
      { id, groups, name: "", disabled: false, mfa: true, emailVerified: true },
      confirmed,
    ).verdict === "allow"
  );
}
