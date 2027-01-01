import {
  type Application,
  alignRegistration,
  type Binding,
  type Book,
  bookSchema,
  effective,
  type Rule,
} from "@/lib/policy";

export type PolicyDraft = {
  book: Book;
  version: number;
  orderBefore?: ReadonlyMap<string, string[]>;
};

// Policy rows contain scalars and ordered arrays of scalars. Only object keys may move.
function sameRows(a: object[], b: object[]) {
  const key = (row: object) => JSON.stringify(row, Object.keys(row).sort());
  return (
    a === b ||
    (a.length === b.length &&
      a.every((row, i) => {
        const other = b[i];
        return row === other || (other !== undefined && key(row) === key(other));
      }))
  );
}

export function samePolicy(a: Book, b: Book) {
  return sameRows(a.rules, b.rules) && sameRows(a.sets, b.sets) && sameRows(a.apps, b.apps);
}

export function draftPolicy(base: PolicyDraft, book: Book): PolicyDraft {
  // Remember the first order per application across moves and edits. Replacing
  // a reference ends the sequence so undo can never add a removed rule.
  const previous = new Map(base.book.apps.map((app) => [app.clientId, app.order]));
  const orderBefore = new Map<string, string[]>();
  for (const { clientId, order } of book.apps) {
    const start = base.orderBefore?.get(clientId) ?? previous.get(clientId);
    if (!start || start.length !== order.length || start === order) continue;
    if (order.some((id, index) => id !== start[index]) && order.every((id) => start.includes(id))) {
      orderBefore.set(clientId, start);
    }
  }
  return { version: base.version, book, orderBefore };
}

function referencedSets(rule: Rule) {
  const sets = new Set<string>();
  for (const key of [...rule.include, ...rule.require, ...rule.exclude]) {
    if (key.startsWith("set:")) sets.add(key.slice(4));
  }
  return sets;
}

export function restorePolicy(base: PolicyDraft & { apps: Application[] }, document: unknown) {
  // History comes directly from JSONB. Match the published book's schema order before impact checks.
  const parsed = bookSchema.safeParse(document);
  if (!parsed.success) return;
  const historical = parsed.data;
  const adjustments: { app: Application; previous: Binding; next: Binding }[] = [];
  for (const [index, previous] of historical.apps.entries()) {
    const app = base.apps.find((item) => item.id === previous.clientId);
    // The directory also lists unavailable clients with their original callback strings.
    if (!app || app.redirects.some((uri) => !URL.canParse(uri))) return;
    if (previous.registeredGroup && (!app.managed || !app.group || previous.order.length)) return;
    const next = alignRegistration(previous, app.managed, app.private, app.redirects);
    if (!sameRows([previous], [next])) adjustments.push({ app, previous, next });
    historical.apps[index] = next;
  }
  const existing = new Set(historical.apps.map((binding) => binding.clientId));
  const retained = base.book.apps.filter((binding) => !existing.has(binding.clientId));
  if (!retained.length) return { ...draftPolicy(base, historical), adjustments };
  // A later binding must still resolve. Historical definitions win for shared IDs.
  const needed = new Set(retained.flatMap((binding) => binding.order));
  for (const rule of historical.rules) needed.delete(rule.id);
  const rules = base.book.rules.filter((rule) => needed.has(rule.id));
  const sets = new Set(rules.flatMap((rule) => [...referencedSets(rule)]));
  for (const set of historical.sets) sets.delete(set.id);
  const merged = bookSchema.safeParse({
    apps: [...historical.apps, ...retained],
    rules: [...historical.rules, ...rules],
    sets: [...historical.sets, ...base.book.sets.filter((set) => sets.has(set.id))],
  });
  if (merged.success) return { ...draftPolicy(base, merged.data), adjustments };
}

export function publication(draft: PolicyDraft, data: { version: number; testVersion: number }) {
  // The latest test suite is rerun on each preview. A policy edit never changes its base.
  if (draft.version !== data.version) return;
  return { version: draft.version, body: { book: draft.book, testVersion: data.testVersion } };
}

// Keep the directory order, even if the same set is mentioned by several rules or clauses.
export function policyReferences(book: Book, apps: Application[]) {
  const bindings = new Map(book.apps.map((binding) => [binding.clientId, binding]));
  const rules = new Map(book.rules.map((rule) => [rule.id, rule]));
  const byRule = new Map<string, Application[]>();
  const bySet = new Map<string, { rules: Rule[]; apps: Application[] }>();
  const setsByRule = new Map<string, Set<string>>();
  for (const rule of book.rules) {
    byRule.set(rule.id, []);
    const sets = referencedSets(rule);
    setsByRule.set(rule.id, sets);
    for (const id of sets) {
      const refs = bySet.get(id);
      if (refs) refs.rules.push(rule);
      else bySet.set(id, { rules: [rule], apps: [] });
    }
  }
  for (const app of apps) {
    const sets = new Set<string>();
    for (const key of bindings.get(app.id)?.order ?? []) {
      byRule.get(key)?.push(app);
      for (const id of setsByRule.get(key) ?? []) sets.add(id);
    }
    for (const id of sets) bySet.get(id)?.apps.push(app);
  }
  return { byRule, bySet, rules, bindings };
}

function canMatch(clauses: string[][], blocked: (condition: string) => boolean) {
  let candidates: string[] | undefined;
  for (const clause of clauses) {
    const choices = clause.filter((condition) => !blocked(condition));
    // A clause limits the account ID only when every remaining choice names a user.
    if (choices.some((condition) => !condition.startsWith("user:"))) continue;
    const users = new Set(choices);
    candidates = candidates ? candidates.filter((id) => users.has(id)) : choices;
    if (!candidates.length) return false;
  }
  return true;
}

// This detects policies that cannot grant access. Actual admission still depends
// on the account, application state, network and verification.
export function hasAccessPath(book: Book, app: Application) {
  const b = effective(book, app);
  if (app.managed && !app.group) return false;
  const members = (condition: string) =>
    condition.startsWith("set:")
      ? (book.sets.find((set) => set.id === condition.slice(4))?.members ?? [])
      : [condition];
  const everyone = (condition: string) =>
    condition === "everyone" || (app.managed && condition === `group:${app.group}`);
  const denied = new Set<string>();
  const conditional: { clauses: string[][]; exclude: string[] }[] = [];
  function canAllow(clauses: string[][], blocked: (condition: string) => boolean) {
    const required = [...clauses];
    const implies = (targets: string[]) =>
      required.some((choices) => choices.every((id) => blocked(id) || targets.includes(id)));
    // One account must satisfy the allow and escape every deny that necessarily matches.
    for (const deny of conditional) {
      if (deny.clauses.every(implies)) required.push(deny.exclude);
    }
    return canMatch(required, blocked);
  }
  for (const id of b.order) {
    const rule = book.rules.find((r) => r.id === id);
    if (!rule) return false;
    const exclude = new Set(rule.exclude.flatMap(members));
    const clauses = [rule.include.flatMap(members), ...rule.require.map(members)].filter(
      (choices) => !choices.some(everyone),
    );
    const blocked = (condition: string) => exclude.has(condition) || denied.has(condition);
    if ([...exclude].some(everyone)) continue;
    if (rule.effect === "allow") {
      if (canAllow(clauses, blocked)) return true;
      continue;
    }
    if (!canMatch(clauses, blocked)) continue;
    if (!exclude.size && clauses.length <= 1) {
      const [targets] = clauses;
      if (!targets) return false;
      for (const condition of targets) denied.add(condition);
    } else conditional.push({ clauses, exclude: [...exclude] });
  }
  if (app.managed) return !!b.registeredGroup && !b.order.length;
  return b.fallback && canAllow([], (condition) => denied.has(condition));
}

export function bind(book: Book, item: Binding): Book {
  return {
    ...book,
    apps: book.apps.some((a) => a.clientId === item.clientId)
      ? book.apps.map((a) => (a.clientId === item.clientId ? item : a))
      : [...book.apps, item],
  };
}

export function draftSet(book: Book, row: Book["sets"][number]): Book {
  const exists = book.sets.some((set) => set.id === row.id);
  return {
    ...book,
    sets: exists ? book.sets.map((set) => (set.id === row.id ? row : set)) : [...book.sets, row],
  };
}

// Editing a definition must leave all bindings intact, even when no application uses it.
// Passing a target explicitly adds a new rule or replaces a shared reference with a local copy.
export function draftRule(book: Book, row: Rule, target?: Binding, copyId?: string): Book {
  const exists = book.rules.some((rule) => rule.id === row.id);
  if (!target) {
    if (!exists) throw new Error("请选择应用");
    return { ...book, rules: book.rules.map((rule) => (rule.id === row.id ? row : rule)) };
  }
  if (exists && !target.order.includes(row.id)) throw new Error("此应用未引用该策略");
  const id = exists ? (copyId ?? crypto.randomUUID()) : row.id;
  return bind(
    { ...book, rules: [...book.rules, { ...row, id }] },
    {
      ...target,
      registeredGroup: false,
      order: exists
        ? target.order.map((key) => (key === row.id ? id : key))
        : [...target.order, id],
    },
  );
}
