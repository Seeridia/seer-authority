import { z } from "zod";

const id = z
  .string()
  .min(1)
  .max(128)
  .regex(/^[\w.-]+$/);
const label = z
  .string()
  .trim()
  .min(1)
  .max(90)
  .regex(/^[^\p{C}]+$/u);
const unique = <T>(v: T[]) => new Set(v).size === v.length;
const condition = z
  .string()
  .max(142)
  .regex(/^(everyone|(group|user|set):[\w.-]+)$/);
const clauses = z.array(condition).max(128).refine(unique);
const rule = z.strictObject({
  id,
  name: label,
  effect: z.enum(["allow", "deny"]),
  include: clauses.refine((v) => v.length > 0),
  require: clauses,
  exclude: clauses,
});
const binding = z.strictObject({
  registeredGroup: z.boolean().optional(),
  minutes: z.number().int().min(5).max(10080),
  clientId: id,
  fallback: z.boolean(),
  privateNetwork: z.boolean(),
  mfa: z.boolean(),
  order: z.array(id).max(64).refine(unique),
  origins: z
    .array(
      z
        .string()
        .max(512)
        .refine((v) => {
          try {
            const u = new URL(v);
            return (
              u.origin === v &&
              !v.includes("*") &&
              (u.protocol === "https:" ||
                (u.protocol === "http:" &&
                  ["localhost", "127.0.0.1", "[::1]"].includes(u.hostname)))
            );
          } catch {
            return false;
          }
        }),
    )
    .max(8)
    .refine(unique),
});
const conditionSet = z.strictObject({
  id,
  name: label,
  members: clauses.refine((v) => v.length > 0 && v.every((c) => !c.startsWith("set:"))),
});
const distinct = <T extends { id: string }>(rows: T[]) => unique(rows.map((x) => x.id));
export const bookSchema = z
  .strictObject({
    rules: z.array(rule).max(256).refine(distinct),
    sets: z.array(conditionSet).max(128).refine(distinct),
    apps: z
      .array(binding)
      .max(256)
      .refine((ls) => unique(ls.map((x) => x.clientId))),
  })
  .refine(
    (b) =>
      b.apps.every((app) => app.order.every((key) => b.rules.some((r) => r.id === key))) &&
      b.rules.every((r) =>
        [...r.include, ...r.require, ...r.exclude].every(
          (c) => !c.startsWith("set:") || b.sets.some((s) => s.id === c.slice(4)),
        ),
      ),
  );
export const testSchema = z.strictObject({
  id,
  name: label,
  clientId: id,
  userId: id,
  network: z.enum(["private", "public", "unknown"]),
  proof: z.enum(["verified", "missing", "unknown"]),
  expected: z.enum(["allow", "deny", "verify", "unknown"]),
});
export type Book = z.infer<typeof bookSchema>;
export type Rule = z.infer<typeof rule>;
export type Binding = z.infer<typeof binding>;
export type TestCase = z.infer<typeof testSchema>;
export type Subject = {
  id: string;
  name: string;
  groups: string[];
  disabled: boolean;
  mfa: boolean;
  emailVerified: boolean;
};
export type Application = {
  id: string;
  name: string;
  group: string | null;
  private: boolean;
  managed: boolean;
  enabled: boolean;
  unavailable?: string;
  redirects: string[];
};
export type Evidence = Pick<TestCase, "proof" | "network">;
export const emptyBook = (): Book => ({ rules: [], sets: [], apps: [] });
export const baseline = (app: Application): Binding => ({
  minutes: app.managed ? 30 : 10080,
  clientId: app.id,
  privateNetwork: app.private,
  mfa: app.managed,
  fallback: false,
  order: [],
  origins: [],
});
export function effective(book: Book, app: Application) {
  const item = book.apps.find((a) => a.clientId === app.id);
  return item ?? baseline(app);
}
// A policy may shorten a session, never raise the platform limit.
export function sessionMinutes(minutes: number, unrestrictedReader: boolean) {
  return Math.min(minutes, unrestrictedReader ? 7 * 24 * 60 : 30);
}
export function policyMinutes(app: Application, binding: Binding) {
  return sessionMinutes(
    binding.minutes,
    !(app.managed || app.private || binding.mfa || binding.privateNetwork),
  );
}
export function conditions(book: Book, s: Pick<Subject, "id" | "groups">) {
  const has = (k: string) =>
    k === "everyone" ||
    k === "user:" + s.id ||
    (k.startsWith("group:") && s.groups.includes(k.slice(6)));
  return (k: string) =>
    k.startsWith("set:") ? !!book.sets.find((c) => c.id === k.slice(4))?.members.some(has) : has(k);
}
export type Decision = {
  verdict: TestCase["expected"];
  reason: string;
  trace: { name: string; result: string }[];
};
export function decide(book: Book, app: Application, person: Subject, env: Evidence): Decision {
  const trace: Decision["trace"] = [];
  const out = (verdict: Decision["verdict"], reason: string) => ({ verdict, reason, trace });
  if (!app.enabled || person.disabled)
    return out("deny", app.enabled ? "账户已停用" : "应用已停用");
  if (app.unavailable) return out("deny", app.unavailable);
  const b = book.apps.find((a) => a.clientId === app.id);
  if (!b) return out("deny", "应用未绑定访问策略");
  if (app.private || b.privateNetwork) {
    if (env.network === "unknown") return out("unknown", "缺少网络信息");
    if (env.network !== "private") return out("deny", "需要连接私网");
  }
  if (app.managed || b.mfa) {
    if (!person.mfa) return out("deny", "尚未开启双重验证");
    if (env.proof === "unknown") return out("unknown", "缺少验证记录");
    if (env.proof !== "verified") return out("verify", "需要本次双重验证");
  }
  if (app.managed && (!app.group || !person.groups.includes(app.group) || !person.emailVerified))
    return out("deny", "未满足管理应用的成员或邮箱要求");
  // A deployed management application always retains its original group boundary.
  const has = conditions(book, person);
  let verdict: Decision | undefined;
  for (const key of b.order) {
    const r = book.rules.find((row) => row.id === key);
    if (!r) return out("deny", "策略不存在");
    let result = "未执行";
    if (!verdict) {
      if (r.exclude.some(has)) result = "已排除";
      else if (!r.include.some(has) || !r.require.every(has)) result = "未匹配";
      else {
        result = r.effect === "allow" ? "允许" : "阻止";
        verdict = out(r.effect, r.name);
      }
    }
    trace.push({ name: r.name, result });
  }
  if (verdict) return verdict;
  if (app.managed && b.registeredGroup && !b.order.length) return out("allow", "指定权限组");
  return !app.managed && b.fallback ? out("allow", "默认访问") : out("deny", "没有匹配的允许规则");
}
export function referencedGroups(book: Book, clientId: string) {
  const binding = book.apps.find((a) => a.clientId === clientId);
  const keys = new Set<string>();
  const add = (c: string) => {
    if (c.startsWith("group:")) keys.add(c.slice(6));
  };
  for (const rule of book.rules) {
    if (!binding?.order.includes(rule.id)) continue;
    for (const clause of [...rule.include, ...rule.require, ...rule.exclude]) {
      add(clause);
      if (clause.startsWith("set:"))
        book.sets.find((s) => s.id === clause.slice(4))?.members.forEach(add);
    }
  }
  return keys;
}
export function dependencies(book: Book, app: Application) {
  const b = effective(book, app);
  const rules = b.order.map((id) => book.rules.find((r) => r.id === id));
  const members = new Set(
    rules.flatMap((r) => (r ? [...r.include, ...r.exclude, ...r.require] : [])),
  );
  return JSON.stringify([
    b,
    rules,
    book.sets.filter((s) => members.has("set:" + s.id)),
    book.apps.some((a) => a.clientId === app.id),
  ]);
}
export function warnings(book: Book, app: Application, people: Subject[] = []) {
  const items: string[] = [];
  const earlier: Rule[] = [];
  for (const key of effective(book, app).order) {
    const r = book.rules.find((x) => x.id === key);
    if (!r) continue;
    if (
      r.exclude.includes("everyone") ||
      r.include.every((x) => r.exclude.includes(x)) ||
      r.require.some((x) => r.exclude.includes(x))
    )
      items.push(r.name + " 的条件互相矛盾。");
    for (const a of earlier) {
      if (
        !a.require.length &&
        !a.exclude.length &&
        (a.include.includes("everyone") || r.include.every((x) => a.include.includes(x)))
      )
        items.push(a.name + " 已匹配全部目标，" + r.name + " 不会执行。");
    }
    // A group or a rule set may already allow a named individual. Compare the
    // actual first match, including exclusions, rather than just clause strings.
    if (r.effect === "deny" && earlier.some((a) => a.effect === "allow")) {
      const overlaps = people.filter((p) => {
        if (!r.include.includes("user:" + p.id) && !r.require.includes("user:" + p.id))
          return false;
        const has = conditions(book, p);
        const matches = (entry: Rule) =>
          entry.include.some(has) && entry.require.every(has) && !entry.exclude.some(has);
        return matches(r) && earlier.find(matches)?.effect === "allow";
      });
      if (overlaps.length)
        items.push(
          r.name + " 对 " + overlaps.length + " 位指定用户不生效。请将阻止规则移到允许规则之前。",
        );
    }
    earlier.push(r);
  }
  return items;
}
export const confirmed = { network: "private", proof: "verified" } as const;
export function regress(book: Book, apps: Application[], people: Subject[], tests: TestCase[]) {
  return tests.map((t) => {
    const a = apps.find((x) => x.id === t.clientId),
      u = people.find((x) => x.id === t.userId);
    const d =
      a && u
        ? decide(book, a, u, t)
        : { verdict: "unknown" as const, reason: "账户或应用不存在", trace: [] };
    return { ...t, ...d, passed: d.verdict !== "unknown" && d.verdict === t.expected };
  });
}

/** Reconcile changes to a registered client without granting access to new origins. */
export function alignRegistration(
  binding: Binding,
  managed: boolean,
  privateOnly: boolean,
  redirects: string[],
): Binding {
  const origins = new Set(redirects.map((uri) => new URL(uri).origin));
  return {
    ...binding,
    fallback: !managed && binding.fallback,
    privateNetwork: privateOnly || binding.privateNetwork,
    mfa: managed || binding.mfa,
    minutes: managed ? Math.min(30, binding.minutes) : binding.minutes,
    origins: binding.origins.filter((o) => origins.has(o)),
  };
}
