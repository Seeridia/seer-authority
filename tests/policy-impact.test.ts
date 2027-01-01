import assert from "node:assert/strict";
import { test } from "node:test";
import { bind, draftRule } from "../src/components/console/policy-draft";
import { denialRisk, reviewPolicy } from "../src/components/console/policy-impact";
import { type Application, type Book, baseline, type Rule, type TestCase } from "../src/lib/policy";

const apps = ["blog", "forum", "wiki", "news"].map(
  (id): Application => ({
    id,
    name: id,
    enabled: true,
    private: false,
    managed: false,
    group: null,
    redirects: [],
  }),
);
const people = ["writer", "reader"].map((id) => ({
  id,
  name: id,
  username: null,
  version: 1,
  groups: ["members"],
  mfa: true,
  disabled: false,
  emailVerified: true,
}));
const rule: Rule = {
  id: "members",
  name: "Members",
  effect: "allow",
  include: ["set:staff"],
  require: [],
  exclude: [],
};
const book: Book = {
  sets: [{ id: "staff", name: "Staff", members: ["group:members"] }],
  rules: [rule],
  apps: apps.slice(0, 2).map((app) => ({ ...baseline(app), order: [rule.id] })),
};
const at = "2026-01-01T12:00:00Z";
const sessions = ["blog", "blog", "forum"].map((clientId, index) => ({
  clientId,
  userId: "writer",
  ref: String(index),
  proof: index !== 0,
  at: index === 1 ? "2026-01-01T11:30:00Z" : "2026-01-01T11:58:00Z",
  until: "2026-01-01T13:00:00Z",
}));
const data = { apps, people, book, sessions, at, tests: [] as TestCase[] };

test("shared edits count accounts once per category, including losses without sessions", () => {
  const denied = draftRule(book, { ...rule, effect: "deny" });
  const next = {
    ...denied,
    apps: [...denied.apps, ...apps.slice(2).map((app) => ({ ...baseline(app), fallback: true }))],
  };
  const review = reviewPolicy(data, next);
  assert.deepEqual(review.closed, apps.slice(0, 2));
  assert.deepEqual(denialRisk(data, next, review.apps), { closed: review.closed, noMembers: [] });
  assert.deepEqual(review.totals, { gained: 2, lost: 2, stopped: 3, reauth: 0 });
  assert.deepEqual(
    review.rows.filter((r) => r.person.id === "reader").map((r) => r.stop),
    [0, 0, 0, 0],
  );
  assert.equal(reviewPolicy(data, book).rows.length, 0);
});

test("a dedicated copy affects one app, and restoring membership clears all-denied risk", () => {
  const next = draftRule(book, { ...rule, effect: "deny" }, book.apps[1]);
  const review = reviewPolicy(data, next);
  assert.deepEqual(review.apps, [apps[1]]);
  assert.deepEqual(review.closed, [apps[1]]);
  assert.deepEqual(review.totals, { gained: 0, lost: 2, stopped: 1, reauth: 0 });
  assert.deepEqual(reviewPolicy({ ...data, book: next }, book).closed, []);
});

test("MFA, private network and expiry count each interrupted session only once", () => {
  const [blog, forum] = book.apps;
  assert.ok(blog && forum);
  const changed = bind(book, { ...blog, mfa: true });
  const review = reviewPolicy(data, changed);
  // One login lacks proof. The other reaches the 30-minute limit exactly.
  assert.deepEqual(review.totals, { gained: 0, lost: 0, stopped: 2, reauth: 1 });
  const both = bind(bind(changed, { ...blog, mfa: true, privateNetwork: true }), {
    ...forum,
    privateNetwork: true,
  });
  assert.deepEqual(reviewPolicy(data, both).totals, { gained: 0, lost: 0, stopped: 3, reauth: 1 });
  const verified = sessions.map((session) => ({ ...session, proof: true }));
  assert.equal(reviewPolicy({ ...data, sessions: verified }, changed).totals.stopped, 1);
});

test("a changed set reaches every referencing app, while unrelated definitions stay unbound", () => {
  const next = { ...book, sets: [{ id: "staff", name: "Staff", members: ["user:reader"] }] };
  assert.deepEqual(reviewPolicy(data, next).apps, apps.slice(0, 2));
  const unused = { ...book, rules: [...book.rules, { ...rule, id: "other" }] };
  assert.deepEqual(reviewPolicy(data, unused).apps, []);
});

test("losing every current member is distinct from a rule that can never allow anyone", () => {
  const next = { ...book, sets: [{ id: "staff", name: "Staff", members: ["group:guests"] }] };
  const review = reviewPolicy(data, next);
  assert.deepEqual(review.closed, []);
  assert.deepEqual(review.noMembers, apps.slice(0, 2));
  assert.deepEqual(denialRisk(data, next, review.apps), {
    closed: [],
    noMembers: review.noMembers,
  });
  const restored = reviewPolicy({ ...data, book: next }, book);
  assert.deepEqual(restored.noMembers, []);
  assert.deepEqual(restored.closed, []);
});

test("failed or unknown saved cases independently block publication", () => {
  const sample: TestCase = {
    id: "case",
    name: "Member",
    userId: "reader",
    clientId: "blog",
    network: "unknown",
    proof: "unknown",
    expected: "allow",
  };
  const input = { ...data, tests: [sample] };
  assert.equal(reviewPolicy(input, book).regression.blocked, false);
  const failed = reviewPolicy(input, draftRule(book, { ...rule, effect: "deny" })).regression;
  assert.equal(failed.failed, 1);
  assert.equal(failed.blocked, true);
  const blog = book.apps[0];
  assert.ok(blog);
  const missing = reviewPolicy(input, bind(book, { ...blog, mfa: true })).regression;
  assert.equal(missing.unknown, 1);
  assert.equal(missing.failed, 0);
  assert.equal(missing.blocked, true);
});
