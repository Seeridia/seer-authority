import { isDeepStrictEqual } from "node:util";
import { eq } from "drizzle-orm";
import { z } from "zod";
import { type Book, bookSchema, testSchema } from "../../lib/policy";
import { published } from "../access/rules";
import { accessChange } from "../admin/access";
import { fault } from "../admin/audit";
import { accessTests } from "../db/schema";
import type { Access } from "./context";

function referencedSets(book: Book, rules: Book["rules"]) {
  const refs = new Set(rules.flatMap((r) => [...r.include, ...r.require, ...r.exclude]));
  return book.sets.filter((s) => refs.has("set:" + s.id));
}
export function selection(book: Book, ids: string[]): Book {
  const apps = book.apps.filter((a) => ids.includes(a.clientId));
  const used = new Set(apps.flatMap((a) => a.order));
  const rules = book.rules.filter((r) => used.has(r.id));
  return { apps, rules, sets: referencedSets(book, rules) };
}
export async function suite(ctx: Access) {
  const [row] = await ctx.tx.select().from(accessTests).where(eq(accessTests.key, "suite"));
  const ids = ctx.token.apps;
  return {
    testVersion: row?.version ?? 1,
    tests: (row?.cases ?? []).filter((t) => !ids || ids.includes(t.clientId)),
  };
}
// Only replace the visible subgraph. A shared rule/set may be detached and
// copied, but a scoped token can never change it for an unselected application.
export function mergeBook(current: Book, patch: Book, apps: string[]) {
  const visible = selection(current, apps);
  const elsewhere = selection(
    current,
    current.apps.map((a) => a.clientId).filter((id) => !apps.includes(id)),
  );
  if (!isDeepStrictEqual(selection(patch, apps), patch)) return;
  const merge = <T extends { id: string }>(all: T[], owned: T[], shared: T[], next: T[]) => {
    const keep = all.filter(
      (r) => !owned.some((x) => x.id === r.id) || shared.some((x) => x.id === r.id),
    );
    for (const r of next) {
      const before = keep.find((x) => x.id === r.id);
      if (before && (!owned.some((x) => x.id === r.id) || !isDeepStrictEqual(before, r))) return;
      if (!before) keep.push(r);
    }
    return keep;
  };
  const rules = merge(current.rules, visible.rules, elsewhere.rules, patch.rules);
  // The library may also contain saved, unassigned rules. Preserve the sets
  // they depend on, even when no other app currently references those rules.
  const editable = new Set(visible.rules.map((r) => r.id));
  for (const rule of elsewhere.rules) editable.delete(rule.id);
  const sharedSets = referencedSets(
    current,
    current.rules.filter((r) => !editable.has(r.id)),
  );
  const sets = merge(current.sets, visible.sets, sharedSets, patch.sets);
  if (!rules || !sets) return;
  const checked = bookSchema.safeParse({ rules, sets, apps: [...elsewhere.apps, ...patch.apps] });
  return checked.success ? checked.data : undefined;
}
export async function policyPlan(ctx: Access, body: unknown, tests: boolean) {
  const ids = ctx.token.apps;
  if (!ids) return accessChange(ctx, body, tests);
  const hidden = () => fault(403, "out_of_scope", ctx.requestId);
  if (tests) {
    const parsed = z.strictObject({ tests: z.array(testSchema).max(200) }).safeParse(body);
    if (!parsed.success) return fault(400, "invalid_request", ctx.requestId);
    if (parsed.data.tests.some((t) => !ids.includes(t.clientId))) return hidden();
    const [row] = await ctx.tx.select().from(accessTests).where(eq(accessTests.key, "suite"));
    return accessChange(
      ctx,
      {
        tests: [
          ...(row?.cases ?? []).filter((t) => !ids.includes(t.clientId)),
          ...parsed.data.tests,
        ],
      },
      true,
    );
  }
  const parsed = z
    .strictObject({ book: bookSchema, testVersion: z.number().int().positive() })
    .safeParse(body);
  if (!parsed.success) return fault(400, "invalid_request", ctx.requestId);
  const { book } = await published(ctx.tx);
  const merged = mergeBook(book, parsed.data.book, ids);
  if (!merged) return hidden();
  return accessChange(ctx, { book: merged, testVersion: parsed.data.testVersion }, false);
}
