import assert from "node:assert/strict";
import test from "node:test";
import {
  type Application,
  alignRegistration,
  type Book,
  baseline,
  bookSchema,
  confirmed,
  decide,
  dependencies,
  effective,
  emptyBook,
  type Rule,
  referencedGroups,
  regress,
  type Subject,
  type TestCase,
  warnings,
} from "@/lib/policy";
import { validateReferences } from "@/server/admin/access";

const reader: Application = {
  id: "blog",
  name: "Blog",
  enabled: true,
  private: false,
  managed: false,
  group: null,
  redirects: ["https://blog.example.org/auth/callback"],
};
const admin: Application = {
  ...reader,
  id: "studio",
  group: "editors",
  managed: true,
  private: true,
};
const actor: Subject = {
  id: "reader",
  name: "林清",
  disabled: false,
  emailVerified: true,
  mfa: true,
  groups: ["editors"],
};
const ordinary = { ...baseline(reader), fallback: false };
const allowed: Rule = {
  id: "edit",
  name: "编辑组",
  effect: "allow",
  include: ["group:editors"],
  require: [],
  exclude: [],
};
const denied: Rule = {
  id: "block",
  name: "暂停访问",
  effect: "deny",
  include: ["everyone"],
  require: [],
  exclude: [],
};
function rules(...list: Rule[]): Book {
  return { rules: list, sets: [], apps: [{ ...ordinary, order: list.map((r) => r.id) }] };
}
test("new clients remain closed until explicitly bound, and identity status takes precedence", () => {
  const b = rules();
  assert.equal(decide(b, reader, actor, confirmed).verdict, "deny");
  assert.ok(b.apps[0]);
  b.apps[0].fallback = true;
  assert.equal(decide(b, reader, actor, confirmed).verdict, "allow");
  assert.equal(decide(b, reader, { ...actor, disabled: true }, confirmed).verdict, "deny");
  assert.equal(decide(b, { ...reader, enabled: false }, actor, confirmed).verdict, "deny");
});
test("legacy administration keeps group, private ingress, email and MFA requirements through a login settings edit", () => {
  const b = emptyBook();
  assert.equal(decide(b, admin, actor, confirmed).verdict, "deny");
  assert.equal(decide(b, reader, actor, confirmed).verdict, "deny");
  b.apps.push({
    ...effective(b, admin),
    registeredGroup: true,
    minutes: 10,
    origins: ["https://blog.example.org"],
  });
  assert.equal(decide(b, admin, actor, confirmed).verdict, "allow");
  assert.equal(validateReferences(b, [admin], [actor], []), true);
  for (const change of [{ groups: [] }, { emailVerified: false }, { mfa: false }])
    assert.equal(decide(b, admin, { ...actor, ...change }, confirmed).verdict, "deny");
  assert.equal(decide(b, admin, actor, { ...confirmed, network: "public" }).verdict, "deny");
  assert.equal(decide(b, admin, actor, { ...confirmed, network: "unknown" }).verdict, "unknown");
  assert.equal(decide(b, admin, actor, { ...confirmed, proof: "missing" }).verdict, "verify");
  assert.ok(b.apps[0]);
  b.apps[0].fallback = true;
  assert.equal(validateReferences(b, [admin], [actor], []), false);
});
test("first matching rule wins, exclusion skips only that rule and traces preserve order", () => {
  const b = rules(
    { ...denied, exclude: ["group:editors"] },
    { ...allowed, include: ["user:other", "set:team"], require: ["everyone", "user:reader"] },
  );
  b.sets.push({ id: "team", name: "成员", members: ["group:editors", "group:proofreaders"] });
  assert.deepEqual(
    decide(b, reader, actor, confirmed).trace.map((x) => x.result),
    ["已排除", "允许"],
  );
  assert.equal(decide(b, reader, { ...actor, id: "other" }, confirmed).verdict, "deny");
  assert.equal(decide(b, reader, { ...actor, groups: [] }, confirmed).reason, "暂停访问");
  assert.deepEqual([...referencedGroups(b, "blog")], ["editors", "proofreaders"]);
  const before = dependencies(b, reader);
  assert.ok(b.sets[0]);
  b.sets[0].members = ["user:other"];
  assert.notEqual(dependencies(b, reader), before);
  assert.equal(decide(b, reader, actor, confirmed).verdict, "deny");
  assert.equal(warnings(rules(denied, allowed), reader).length, 1);
  assert.equal(warnings(rules({ ...allowed, exclude: ["everyone"] }), reader).length, 1);
  assert.equal(decide(rules(allowed, denied), reader, actor, confirmed).trace[1]?.result, "未执行");
});
test("references, duplicated positions, recursive groups and noncanonical origins cannot be published", () => {
  const b = rules(allowed);
  const valid = () => validateReferences(b, [reader], [actor], [{ key: "editors" }]);
  assert.equal(valid(), true);
  assert.equal(validateReferences(b, [reader], [actor], []), false);
  assert.ok(b.apps[0]);
  b.apps[0].origins = ["https://other.example.org"];
  assert.equal(valid(), false);
  b.apps[0].origins = ["https://blog.example.org"];
  assert.equal(valid(), true);
  for (const origin of [
    "https://blog.example.org/path",
    "https://*.example.org",
    "http://example.org",
    "https://user@example.org",
  ]) {
    assert.equal(
      bookSchema.safeParse({ ...b, apps: [{ ...ordinary, origins: [origin] }] }).success,
      false,
    );
  }
  assert.equal(
    bookSchema.safeParse({ ...b, sets: [{ id: "x", name: "循环", members: ["set:x"] }] }).success,
    false,
  );
  for (const order of [["edit", "edit"], ["missing"]])
    assert.equal(bookSchema.safeParse({ ...b, apps: [{ ...ordinary, order }] }).success, false);
});
test("saved examples rerun against a draft and missing evidence never counts as passing", () => {
  const t: TestCase = {
    id: "check",
    name: "编辑可以登录",
    clientId: reader.id,
    userId: actor.id,
    expected: "allow",
    ...confirmed,
  };
  const run = (b: Book) =>
    regress(b, [reader], [actor], [t, { ...t, id: "missing", userId: "gone" }]);
  assert.deepEqual(
    run(rules(allowed)).map((x) => x.passed),
    [true, false],
  );
  assert.deepEqual(
    run(rules(denied)).map((x) => x.verdict),
    ["deny", "unknown"],
  );
});

test("registration edits tighten access and never add a new login origin", () => {
  const older = {
    ...ordinary,
    fallback: true,
    minutes: 480,
    origins: ["https://old.example.org", "https://blog.example.org"],
  };
  const next = alignRegistration(older, true, true, [
    "https://blog.example.org/login",
    "https://www.example.org/cb",
  ]);
  assert.deepEqual(next, {
    ...older,
    mfa: true,
    minutes: 30,
    privateNetwork: true,
    fallback: false,
    origins: ["https://blog.example.org"],
  });
  assert.equal(older.fallback, true);
  const full = Array.from({ length: 256 }, (_, index) => ({ ...next, clientId: "app" + index }));
  assert.equal(bookSchema.safeParse({ ...emptyBook(), apps: full }).success, true);
  assert.equal(bookSchema.safeParse({ ...emptyBook(), apps: [...full, next] }).success, false);
});
test("a denial hidden behind a group or set is caught unless the member is excluded", () => {
  const narrow = { ...denied, include: ["user:reader"] };
  const b = rules({ ...allowed, include: ["set:team"] }, narrow);
  b.sets.push({ id: "team", name: "成员", members: ["group:editors"] });
  assert.equal(warnings(b, reader, [actor]).length, 1);
  assert.equal(warnings(b, reader, [{ ...actor, groups: [] }]).length, 0);
  assert.equal(
    warnings(rules({ ...allowed, exclude: ["user:reader"] }, narrow), reader, [actor]).length,
    0,
  );
});
