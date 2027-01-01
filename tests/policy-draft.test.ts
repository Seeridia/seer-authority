import assert from "node:assert/strict";
import { test } from "node:test";
import {
  bind,
  draftPolicy,
  draftRule,
  draftSet,
  hasAccessPath,
  policyReferences,
  publication,
  restorePolicy,
  samePolicy,
} from "../src/components/console/policy-draft";
import { affectedApps, denialRisk } from "../src/components/console/policy-impact";
import {
  type Application,
  type Binding,
  type Book,
  bookSchema,
  type Rule,
} from "../src/lib/policy";
import { validateReferences } from "../src/server/admin/access";

const original: Rule = {
  id: "team",
  name: "Editors",
  include: ["group:editors"],
  require: [],
  exclude: [],
  effect: "allow",
};
const before: Rule = {
  ...original,
  id: "suspended",
  name: "Pause",
  effect: "deny",
  include: ["group:paused"],
};
const blog: Binding = {
  clientId: "blog",
  minutes: 90,
  privateNetwork: false,
  mfa: false,
  origins: ["https://blog.example.test"],
  fallback: false,
  order: [before.id, original.id],
};
const forum: Binding = {
  ...blog,
  clientId: "forum",
  mfa: true,
  privateNetwork: true,
  origins: [],
  order: [original.id, before.id],
};
const book: Book = { apps: [blog, forum], rules: [before, original], sets: [] };
const changed: Rule = { ...original, name: "Writers" };
const blogApp: Application = {
  id: blog.clientId,
  name: "Blog",
  group: null,
  managed: false,
  enabled: true,
  private: false,
  redirects: ["https://blog.example.test/login"],
};
const registrations = [blogApp, { ...blogApp, id: forum.clientId, name: "Forum", redirects: [] }];

test("draft equality ignores top-level property order but preserves the rule and binding order", () => {
  assert.equal(samePolicy(book, { rules: book.rules, sets: [], apps: [blog, forum] }), true);
  assert.equal(samePolicy(book, { ...book, rules: [original, before] }), false);
  assert.equal(
    samePolicy(book, { ...book, apps: [{ ...blog, order: [...blog.order].reverse() }, forum] }),
    false,
  );
});

test("JSONB field order in bindings, rules and sets does not change a policy", () => {
  const staff = { members: ["user:a", "user:b"], name: "Staff", id: "staff" };
  const history = {
    ...book,
    rules: [before, { ...original, include: ["set:staff"] }],
    sets: [staff],
  };
  const current = bookSchema.parse(history);
  assert.equal(samePolicy(current, history), true);
  assert.equal(
    samePolicy(current, draftSet(history, { ...staff, members: ["user:b", "user:a"] })),
    false,
  );
});

test("restored JSONB only affects apps with actual changes in their dependencies", () => {
  const history = {
    ...book,
    sets: [{ members: ["user:a"], id: "staff", name: "Staff" }],
    rules: [before, { ...original, include: ["set:staff"] }],
  };
  const apps = registrations;
  const base = { book: bookSchema.parse(history), version: 9, apps };
  const unchanged = restorePolicy(base, history);
  assert.ok(unchanged);
  assert.deepEqual(affectedApps(base.book, unchanged.book, apps), []);
  const changed = restorePolicy(base, { ...history, apps: [{ ...blog, minutes: 30 }] });
  assert.ok(changed);
  assert.deepEqual(affectedApps(base.book, changed.book, apps), [blogApp]);
});

test("invalid history and restorations that exceed the binding limit are rejected", () => {
  const base = { book, version: 9, apps: registrations };
  assert.equal(restorePolicy(base, { ...book, rules: [] }), undefined);
  assert.equal(restorePolicy(base, { ...book, apps: null }), undefined);
  const apps = Array.from({ length: 256 }, (_, i) => ({ ...blog, clientId: `app-${i}` }));
  const all = [...registrations, ...apps.map((b) => ({ ...blogApp, id: b.clientId }))];
  assert.equal(restorePolicy({ ...base, apps: all }, { ...book, apps }), undefined);
});

test("set references include every clause once per app and preserve directory order", () => {
  const team = { id: "staff", name: "Staff", members: ["group:editors"] };
  const second = { ...team, id: "second" };
  const first = { ...before, exclude: ["set:staff"] };
  const last = { ...original, include: ["set:staff"], require: ["set:staff"] };
  const loose = { ...last, id: "unused" };
  const source = { ...book, rules: [first, last, loose], sets: [team, second] };
  const updated = { ...team, members: ["user:writer"] };
  const next = draftSet(source, updated);
  assert.deepEqual(next.sets, [updated, second]);
  assert.deepEqual(source.sets, [team, second]);
  assert.equal(source.apps, next.apps);
  const apps = [{ ...blogApp, id: forum.clientId }, blogApp];
  const refs = policyReferences(next, apps);
  assert.deepEqual(refs.bySet.get(team.id), { rules: [first, last, loose], apps });
  assert.deepEqual(refs.byRule.get(last.id), apps);
  assert.deepEqual(refs.byRule.get(loose.id), []);
  assert.equal(refs.bySet.has(second.id), false);
});

test("a deny ahead of all allowed members closes access, but an exclusion only skips one rule", () => {
  const set = { id: "staff", name: "Staff", members: original.include };
  const deny = { ...before, include: ["set:staff"] };
  const draft = { ...book, sets: [set], rules: [deny, original] };
  assert.equal(hasAccessPath(draft, blogApp), false);
  assert.equal(hasAccessPath(draft, { ...blogApp, id: forum.clientId }), true);
  const skipped = draftRule(draft, { ...deny, exclude: ["everyone"] });
  assert.equal(hasAccessPath(skipped, blogApp), true);
  assert.equal(hasAccessPath(draftSet(draft, { ...set, members: ["group:other"] }), blogApp), true);
  assert.equal(hasAccessPath({ ...book, apps: [] }, blogApp), false);
});

test("one account must satisfy include and every explicit user requirement", () => {
  const impossible = { ...original, include: ["user:a"], require: ["user:b"] };
  const draft = draftRule(book, impossible);
  assert.equal(hasAccessPath(draft, blogApp), false);
  assert.deepEqual(denialRisk({ book, people: [] }, draft, [blogApp]).closed, [blogApp]);
  assert.equal(
    hasAccessPath(draftRule(book, { ...impossible, include: ["user:a", "user:b"] }), blogApp),
    true,
  );
  assert.equal(
    hasAccessPath(draftRule(book, { ...original, require: ["user:a", "user:b"] }), blogApp),
    false,
  );
  assert.equal(hasAccessPath({ ...draft, apps: [{ ...blog, fallback: true }] }, blogApp), true);
  const later = { ...original, id: "later" };
  assert.equal(hasAccessPath(draftRule(draft, later, blog), blogApp), true);
});

test("explicit user sets must share a candidate after exclusions and earlier denials", () => {
  const sets = [
    { id: "ab", name: "AB", members: ["user:a", "user:b"] },
    { id: "bc", name: "BC", members: ["user:b", "user:c"] },
    { id: "ac", name: "AC", members: ["user:a", "user:c"] },
  ];
  const allow = { ...original, include: ["set:ab"], require: ["set:bc"] };
  const draft = { ...book, sets, rules: [before, allow] };
  assert.equal(hasAccessPath(draft, blogApp), true);
  const disjoint = draftSet(draft, { id: "bc", name: "CD", members: ["user:c", "user:d"] });
  assert.equal(hasAccessPath(disjoint, blogApp), false);
  assert.equal(
    hasAccessPath(draftRule(draft, { ...allow, require: ["set:bc", "set:ac"] }), blogApp),
    false,
  );
  assert.equal(hasAccessPath(draftRule(draft, { ...allow, exclude: ["user:b"] }), blogApp), false);
  const denied = draftRule(draft, { ...before, include: ["user:b"] });
  assert.equal(hasAccessPath(denied, blogApp), false);
  assert.equal(hasAccessPath(denied, { ...blogApp, id: forum.clientId }), true);
});

test("required deny exceptions and the allow must share a candidate across sets", () => {
  const sets = [
    { id: "ab", name: "AB", members: ["user:a", "user:b"] },
    { id: "bc", name: "BC", members: ["user:b", "user:c"] },
  ];
  const first = { ...before, include: ["everyone"], exclude: ["set:ab"] };
  const second = { ...before, id: "second", include: ["group:editors"], exclude: ["set:bc"] };
  const allow = { ...original, require: ["group:editors"], include: ["user:a", "user:c"] };
  const draft = {
    sets,
    rules: [first, second, allow],
    apps: [{ ...blog, order: [first.id, second.id, allow.id] }],
  };
  assert.equal(hasAccessPath(draft, blogApp), false);
  assert.equal(hasAccessPath(draftRule(draft, original), blogApp), true);
  assert.equal(hasAccessPath(draftRule(draft, { ...allow, require: [] }), blogApp), true);
  const mixed = { id: "bc", name: "Mixed", members: ["user:c", "group:writers"] };
  assert.equal(hasAccessPath(draftSet(draft, mixed), blogApp), true);
  const excluded = { ...allow, exclude: ["group:writers"] };
  assert.equal(hasAccessPath(draftRule(draftSet(draft, mixed), excluded), blogApp), false);
});

test("dynamic alternatives do not impose an explicit user restriction", () => {
  for (const alternative of ["group:editors", "everyone", "unknown:condition"]) {
    const set = { id: "mixed", name: "Mixed", members: ["user:a", alternative] };
    const allow = { ...original, include: ["user:b"], require: ["set:mixed", "group:other"] };
    const draft = { ...book, rules: [before, allow], sets: [set] };
    assert.equal(hasAccessPath(draft, blogApp), true);
  }
});

test("a direct editor preview cannot publish its old book after a snapshot refresh", () => {
  const opened = { book, version: 7, testVersion: 2 };
  const preview = draftPolicy(opened, draftRule(opened.book, changed));
  const refreshed = {
    book: { ...book, apps: [forum] },
    version: 8,
    testVersion: 3,
  };
  assert.equal(publication(preview, refreshed), undefined);
  assert.equal(preview.version, 7);
  assert.deepEqual(preview.book.apps, [blog, forum]);
  assert.deepEqual(preview.book.rules, [before, changed]);
  assert.deepEqual(refreshed.book.apps, [forum]);
});

test("restoring history retains newer bindings and cannot cross a concurrent publication", () => {
  const historical = { ...book, apps: [{ ...blog, order: [original.id] }] };
  const preview = restorePolicy({ book, version: 9, apps: registrations }, historical);
  assert.ok(preview);
  assert.deepEqual(preview.book.apps, [historical.apps[0], forum]);
  assert.equal(preview.version, 9);
  assert.equal(publication(preview, { version: 10, testVersion: 1 }), undefined);
  assert.deepEqual(book.apps, [blog, forum]);
});

test("restored login requirements and origins follow the current strict registration", () => {
  const strict = {
    ...blogApp,
    private: true,
    managed: true,
    group: "editors",
    redirects: [...blogApp.redirects, "https://new.example.test/callback"],
  };
  const apps = [strict, ...registrations.slice(1)];
  const groups = [{ key: "editors" }, { key: "paused" }];
  const old = { ...blog, fallback: true, origins: [...blog.origins, "https://old.example.test"] };
  const history = { ...book, apps: [old] };
  const current = { ...blog, minutes: 30, privateNetwork: true, mfa: true };
  const base = { book: { ...book, apps: [current, forum] }, version: 11, apps };
  assert.equal(validateReferences(history, apps, [], groups), false);
  const restored = restorePolicy(base, history);
  assert.ok(restored);
  assert.equal(validateReferences(restored.book, apps, [], groups), true);
  assert.deepEqual(restored.book.apps, [current, forum]);
  assert.deepEqual(restored.adjustments, [{ app: strict, previous: old, next: current }]);
  assert.equal(restored.version, 11);
  assert.equal(old.fallback, true);
  assert.equal(old.origins.length, 2);
});

test("a changed callback alone cannot add an origin or loosen historical restrictions", () => {
  const apps = [{ ...blogApp, redirects: ["https://new.example.test/callback"] }];
  const old = { ...blog, minutes: 10, mfa: true, privateNetwork: true };
  const base = { book: { ...book, apps: [{ ...blog, origins: [] }] }, version: 5, apps };
  const restored = restorePolicy(base, { ...book, apps: [old] });
  assert.ok(restored);
  assert.deepEqual(restored.book.apps, [{ ...old, origins: [] }]);
  assert.equal(restored.adjustments.length, 1);
  assert.deepEqual(restorePolicy(base, restored.book)?.adjustments, []);
});

test("a malformed callback blocks restoration only for the affected registration", () => {
  const invalid = { ...blogApp, unavailable: "应用接入配置无效", redirects: ["bad callback"] };
  const base = { book, version: 9, apps: [invalid, ...registrations.slice(1)] };
  assert.equal(restorePolicy(base, book), undefined);
  const unrelated = { ...invalid, id: "unbound" };
  assert.ok(restorePolicy({ ...base, apps: [...registrations, unrelated] }, book));
});

test("restoring an unknown app or inapplicable registered group fails closed", () => {
  const base = { book, version: 9, apps: registrations };
  const missing = { ...blog, clientId: "unknown" };
  const legacy = { ...blog, registeredGroup: true, order: [] };
  assert.equal(restorePolicy(base, { ...book, apps: [missing] }), undefined);
  assert.equal(restorePolicy(base, { ...book, apps: [legacy] }), undefined);
});

test("restoring history keeps only the newer definitions required by retained app bindings", () => {
  const staff = { id: "staff", name: "Staff", members: ["group:editors"] };
  const extra = { ...original, id: "later", require: ["set:staff"] };
  const unused = { ...extra, id: "unused" };
  const newerApp = { ...forum, order: [extra.id, before.id] };
  const current = {
    apps: [blog, newerApp],
    rules: [before, changed, unused, extra],
    sets: [staff, { ...staff, id: "unused" }],
  };
  const history = { ...book, apps: [blog] };
  const restored = restorePolicy({ book: current, version: 4, apps: registrations }, history);
  assert.ok(restored);
  assert.equal(bookSchema.safeParse(restored.book).success, true);
  assert.deepEqual(restored.book, {
    apps: [blog, newerApp],
    rules: [before, original, extra],
    sets: [staff],
  });
  assert.deepEqual(history.rules, [before, original]);
});

test("editing again keeps the original version and only current previews can publish", () => {
  const opened = { book, version: 7, testVersion: 2 };
  const draft = draftPolicy(opened, draftRule(book, changed));
  const preview = draftPolicy(draft, draftRule(draft.book, { ...changed, effect: "deny" }));
  assert.equal(publication(preview, { version: 6, testVersion: 2 }), undefined);
  assert.equal(publication(preview, { version: 8, testVersion: 2 }), undefined);
  assert.deepEqual(publication(preview, { version: 7, testVersion: 3 }), {
    version: 7,
    body: { book: preview.book, testVersion: 3 },
  });
});

test("editing a shared definition changes no binding or rule order", () => {
  const next = draftRule(book, changed);
  assert.deepEqual(next.apps, [blog, forum]);
  assert.deepEqual(next.rules, [before, changed]);
  assert.equal(original.name, "Editors");
});

test("an unreferenced definition stays unbound across edits", () => {
  const loose = { ...book, apps: [{ ...blog, order: [before.id] }] };
  const next = draftRule(loose, changed);
  assert.deepEqual(next.apps, loose.apps);
  assert.deepEqual(next.rules, [before, changed]);
  assert.throws(() => draftRule(loose, changed, loose.apps[0]), /未引用/);
});

test("forking replaces only the selected app's reference without reordering", () => {
  const next = draftRule(book, changed, blog);
  const copy = next.rules.at(-1);
  assert.ok(copy);
  assert.notEqual(copy.id, original.id);
  assert.deepEqual(next.rules, [before, original, { ...changed, id: copy.id }]);
  assert.deepEqual(next.apps[0]?.order, [before.id, copy.id]);
  assert.deepEqual(next.apps[0]?.origins, blog.origins);
  assert.deepEqual(next.apps[1], forum);
  assert.deepEqual(blog.order, [before.id, original.id]);
});

test("a new rule needs an explicit target even if the app order changes", () => {
  const fresh = { ...changed, id: "new" };
  assert.throws(() => draftRule(book, fresh), /请选择应用/);
  for (const apps of [
    [forum, blog],
    [blog, forum],
  ]) {
    const next = draftRule({ ...book, apps }, fresh, forum);
    assert.deepEqual(
      next.apps.find((a) => a.clientId === "blog"),
      blog,
    );
    assert.deepEqual(next.apps.find((a) => a.clientId === "forum")?.order, [
      ...forum.order,
      fresh.id,
    ]);
  }
});
test("the first deny rule replaces group admission without lifting the membership requirement", () => {
  const app: Application = {
    id: "forum",
    name: "Forum",
    group: "editors",
    managed: true,
    enabled: true,
    private: true,
    redirects: [],
  };
  const registered = { ...forum, minutes: 30, order: [], registeredGroup: true };
  const published: Book = { ...book, rules: [], apps: [registered] };
  assert.equal(hasAccessPath(published, app), true);
  const denied = draftRule(published, before, registered);
  assert.equal(hasAccessPath(denied, app), false);
  assert.equal(denied.apps[0]?.registeredGroup, false);
  assert.equal(denied.apps[0]?.mfa, true);
  assert.equal(denied.apps[0]?.privateNetwork, true);
  const allowed = draftRule(denied, original, denied.apps[0]);
  assert.equal(hasAccessPath(allowed, app), true);
  assert.equal(registered.registeredGroup, true);
});

test("Rule order · restore the original order of this draft, independent of other app edits", () => {
  const staged = draftRule(book, changed);
  const opened = { version: 7, book: staged };
  const reordered = draftPolicy(opened, bind(staged, { ...blog, order: [original.id, before.id] }));
  assert.deepEqual(reordered.orderBefore?.get(blog.clientId), blog.order);
  const two = draftPolicy(
    reordered,
    bind(reordered.book, { ...forum, order: [before.id, original.id] }),
  );
  assert.deepEqual(two.orderBefore?.get(forum.clientId), forum.order);
  const restored = draftPolicy(two, bind(two.book, blog));
  assert.equal(restored.orderBefore?.has(blog.clientId), false);
  assert.deepEqual(restored.orderBefore?.get(forum.clientId), forum.order);
  assert.equal(restored.book.rules[1]?.name, changed.name);
  assert.deepEqual(publication(restored, { version: 7, testVersion: 2 }), {
    version: 7,
    body: { book: restored.book, testVersion: 2 },
  });
});

test("Rule order · never rebind a removed rule when restoring a move", () => {
  const reordered = draftPolicy(
    { book, version: 4 },
    bind(book, { ...blog, order: [original.id, before.id] }),
  );
  const renamed = draftPolicy(reordered, draftRule(reordered.book, changed));
  assert.deepEqual(renamed.orderBefore?.get(blog.clientId), blog.order);
  const removed = draftPolicy(renamed, bind(renamed.book, { ...blog, order: [original.id] }));
  assert.equal(removed.orderBefore?.get(blog.clientId), undefined);
  const replaced = { ...blog, order: [original.id, "new-rule"] };
  const next = draftPolicy(reordered, bind(reordered.book, replaced));
  assert.equal(next.orderBefore?.get(blog.clientId), undefined);
});

test("Access path · an earlier required group can cover every later allow, but only within its scope", () => {
  const deny = { ...before, include: ["everyone"], require: ["group:editors"] };
  const blocked = { ...book, rules: [deny, original] };
  assert.equal(hasAccessPath(blocked, blogApp), false);
  assert.equal(hasAccessPath(blocked, { ...blogApp, id: forum.clientId }), true);
  assert.equal(
    hasAccessPath(draftRule(blocked, { ...original, include: ["everyone"] }), blogApp),
    true,
  );
  assert.equal(
    hasAccessPath(draftRule(blocked, { ...deny, exclude: ["user:reader"] }), blogApp),
    true,
  );
  const overlapping = { ...deny, include: ["group:staff"], require: ["group:editors"] };
  assert.equal(hasAccessPath(draftRule(blocked, overlapping), blogApp), true);
  const both = { ...original, require: ["group:staff"] };
  assert.equal(hasAccessPath({ ...book, rules: [overlapping, both] }, blogApp), false);
  const either = { ...both, include: ["group:editors", "group:writers"] };
  assert.equal(hasAccessPath({ ...book, rules: [overlapping, either] }, blogApp), true);
  const strict = { ...blogApp, managed: true, group: "editors" };
  assert.equal(hasAccessPath({ ...book, rules: [overlapping, both] }, strict), false);
});
