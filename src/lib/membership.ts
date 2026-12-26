import {
  type Application,
  type Book,
  confirmed,
  decide,
  regress,
  type Subject,
  type TestCase,
  warnings,
} from "./policy";

// Evaluate one atomic edit. An intermediate selection can match a rule that
// the final selection excludes, and other accounts cannot change its outcome.
export function membershipReview(
  book: Book,
  apps: Application[],
  person: Subject,
  groups: string[],
  tests: TestCase[],
) {
  const next = { ...person, groups };
  const rows = apps.map((app) => {
    const before = decide(book, app, person, confirmed);
    const after = decide(book, app, next, confirmed);
    const gained = before.verdict !== "allow" && after.verdict === "allow";
    // Ignore pre-existing warnings unrelated to this edit. When a managed
    // application's group boundary opens, recheck all denials for this person.
    const issues = warnings(book, app, [next]);
    const existing = issues.length ? warnings(book, app, gained ? [] : [person]) : [];
    const shadowed = issues.filter((issue) => !existing.includes(issue));
    return { app, before, after, gained, shadowed };
  });

  const cases = tests.filter((t) => t.userId === person.id);
  const previous = regress(book, apps, [person], cases);
  const results = regress(book, apps, [next], cases).map((test, i) => ({
    ...test,
    failedNow: !test.passed && previous[i]?.verdict !== test.verdict,
  }));
  const conflict = rows.some((row) => row.shadowed.length)
    ? "policy_shadowed"
    : results.some((test) => test.failedNow)
      ? "regression_failed"
      : undefined;
  return { rows, results, conflict };
}
