import assert from "node:assert/strict";
import { test } from "node:test";
import {
  caseName,
  caseOutcome,
  missingEvidence,
  saveCase,
  startingPoint,
  testReturn,
  unknown,
} from "../src/components/console/policy-simulation";
import {
  type Application,
  baseline,
  emptyBook,
  type Subject,
  type TestCase,
  testSchema,
} from "../src/lib/policy";

const sample: TestCase = {
  id: "member",
  userId: "editor",
  clientId: "blog",
  name: "Team",
  network: "private",
  proof: "verified",
  expected: "allow",
};
const data = { tests: [sample] };

test("direct, embedded and event checks never assume access evidence", () => {
  const blank = startingPoint(data, new URLSearchParams(), false);
  assert.deepEqual(blank, {
    ...unknown,
    clientId: "",
    userId: "",
    caseId: "",
    event: false,
    issue: "",
  });
  const params = new URLSearchParams(
    "event=check&app=blog&user=editor&network=private&proof=verified",
  );
  assert.deepEqual(startingPoint(data, params, true), blank);
  assert.deepEqual(startingPoint(data, params, true, "forum"), { ...blank, clientId: "forum" });
  assert.deepEqual(startingPoint(data, params, false), {
    ...blank,
    clientId: "blog",
    userId: "editor",
    event: true,
  });
});

test("missing evidence lists both requirements and removes each as it is supplied", () => {
  const app: Application = {
    id: "blog",
    name: "Blog",
    enabled: true,
    private: true,
    managed: true,
    group: "team",
    redirects: [],
  };
  const person: Subject = {
    id: "editor",
    name: "Editor",
    disabled: false,
    mfa: true,
    emailVerified: true,
    groups: ["team"],
  };
  const book = { ...emptyBook(), apps: [baseline(app)] };
  assert.deepEqual(missingEvidence(book, app, person, unknown), ["网络环境", "本次双重验证"]);
  assert.deepEqual(missingEvidence(book, app, person, { ...unknown, network: "private" }), [
    "本次双重验证",
  ]);
  assert.deepEqual(missingEvidence(book, app, person, sample), []);
});

test("audit return restores only the selected scenario, rejecting conflicting test inputs", () => {
  const params = new URLSearchParams(
    "from=tests&action=app.access&target=blog&actor=editor&network=private&proof=verified&case=member&limit=1",
  );
  const href = testReturn(params);
  assert.equal(
    href,
    "/admin/tests?app=blog&user=editor&network=private&proof=verified&case=member#test-result",
  );
  const query = new URL(href, "https://example.test").searchParams;
  assert.equal(startingPoint(data, query, false).caseId, sample.id);
  query.set("network", "public");
  assert.match(startingPoint(data, query, false).issue, /冲突/);
  params.append("target", "forum");
  assert.equal(testReturn(params), undefined);
});

test("expectations give immediate feedback, and saving preserves case order", () => {
  assert.equal(caseOutcome("", "deny"), "");
  assert.match(caseOutcome("allow", "deny"), /预期不符.*无法发布/);
  assert.match(caseOutcome("allow", "unknown"), /补充/);
  assert.match(caseOutcome("allow", "allow"), /符合预期/);
  const name = caseName("编".repeat(90), "站".repeat(90), "需要验证");
  assert.equal(testSchema.shape.name.safeParse(name).success, true);
  assert.ok(name.endsWith("需要验证"));
  const added = { ...sample, id: "other", name };
  const changed = { ...sample, expected: "deny" as const };
  const previous = saveCase(data.tests, added);
  assert.deepEqual(saveCase(previous, changed), [changed, added]);
  assert.deepEqual(previous, [sample, added]);
});
