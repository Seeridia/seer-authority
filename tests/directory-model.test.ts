import assert from "node:assert/strict";
import { test } from "node:test";
import {
  accessEstimate,
  accessLog,
  auditReturn,
  currentMember,
  deniedActivity,
  groupForLink,
  membershipImpact,
} from "../src/components/console/directory-model";
import { membershipReview } from "../src/lib/membership";
import { type Application, type Book, baseline, confirmed, emptyBook } from "../src/lib/policy";

const groups = ["editors", "maintainers"].map((key) => ({
  key,
  name: key,
  version: 1,
  members: 1,
  clients: [],
}));
const editor = {
  id: "editor",
  username: "editor",
  name: "Editor",
  version: 2,
  groups: ["editors", "maintainers"],
  disabled: false,
  mfa: true,
  emailVerified: true,
};
const app: Application = {
  id: "blog",
  name: "Blog",
  enabled: true,
  group: null,
  private: false,
  managed: false,
  redirects: [],
};

test("only an absent group link selects the first group", () => {
  const select = (query: string) => groupForLink(groups, new URLSearchParams(query));
  assert.equal(select(""), groups[0]);
  assert.equal(select("group=maintainers"), groups[1]);
  for (const query of ["group=", "group=missing", "group=editors&group=maintainers", "group=%20"])
    assert.equal(select(query), undefined);
  assert.equal(groupForLink([], new URLSearchParams()), undefined);
});

test("membership previews reject stale versions and expired or replaced group membership", () => {
  const find = (groups: string[], version = editor.version) =>
    currentMember([editor], { id: editor.id, groups, version });
  assert.equal(find([...editor.groups].reverse()), editor);
  assert.equal(find(editor.groups, 1), undefined);
  assert.equal(find(["maintainers"]), undefined);
  assert.equal(find(["guests", "maintainers"]), undefined);
  assert.equal(currentMember([], editor), undefined);
});

test("application estimates distinguish published decisions from missing login evidence", () => {
  const binding = { ...baseline(app), fallback: true };
  const book = { ...emptyBook(), apps: [binding] };
  assert.deepEqual(accessEstimate(book, app, editor), { verdict: "allow", reason: "默认访问" });
  assert.deepEqual(accessEstimate(emptyBook(), app, editor), {
    verdict: "deny",
    reason: "应用未绑定访问策略",
  });
  const restricted = { ...book, apps: [{ ...binding, privateNetwork: true, mfa: true }] };
  assert.deepEqual(accessEstimate(restricted, app, editor), {
    verdict: "unknown",
    reason: "缺少网络环境、本次双重验证",
  });
  assert.deepEqual(accessEstimate(restricted, app, { ...editor, disabled: true }), {
    verdict: "deny",
    reason: "账户已停用",
  });
});

test("expiry shows lost access and changed reasons while preserving the regression block", () => {
  const archive = { ...app, id: "archive", name: "Archive" };
  const notes = { ...app, id: "notes", name: "Notes" };
  const book: Book = {
    sets: [],
    rules: [
      {
        id: "edit",
        name: "Editors",
        effect: "allow",
        include: ["group:editors"],
        require: [],
        exclude: [],
      },
    ],
    apps: [
      { ...baseline(app), order: ["edit"] },
      { ...baseline(archive), order: ["edit"], fallback: true },
      baseline(notes),
    ],
  };
  const apps = [app, archive, notes];
  const afterExpiry = ["maintainers"];
  const review = membershipReview(book, apps, editor, afterExpiry, [
    {
      ...confirmed,
      id: "edit-blog",
      name: "Edit Blog",
      clientId: app.id,
      userId: editor.id,
      expected: "allow",
    },
  ]);
  const impact = membershipImpact(review);
  assert.equal(review.conflict, "regression_failed");
  assert.deepEqual([...impact.lost], ["blog"]);
  assert.equal(impact.gained, 0);
  assert.deepEqual(
    impact.changes.map((row) => row.app.id),
    ["blog", "archive"],
  );
  assert.deepEqual(
    impact.unchanged.map((row) => row.app.id),
    ["notes"],
  );
  const restore = membershipReview(
    book,
    apps,
    { ...editor, groups: afterExpiry },
    editor.groups,
    [],
  );
  assert.equal(restore.conflict, undefined);
  assert.equal(membershipImpact(restore).gained, 1);
});

test("actual access links filter actor and application, and return only to the original view", () => {
  const query = (path: string) => new URL(path, "https://example.test").searchParams;
  const user = query(accessLog(editor.id, app.id));
  assert.equal(user.get("actor"), editor.id);
  assert.equal(user.get("target"), app.id);
  assert.equal(user.get("action"), "app.access");
  assert.equal(auditReturn(user)?.href, "/admin/users/editor#application-access-blog");
  assert.equal(
    auditReturn(query(accessLog(editor.id)))?.href,
    "/admin/users/editor#application-access",
  );
  const group = query(accessLog(editor.id, app.id, "editors"));
  assert.equal(auditReturn(group)?.href, "/admin/groups?group=editors#application-access-blog");
  group.append("group", "maintainers");
  assert.equal(auditReturn(group), undefined);
  user.set("actor", "../other");
  assert.equal(auditReturn(user), undefined);
  assert.equal(auditReturn(query("/?from=user&target=editor"))?.href, "/admin/users/editor");
  assert.equal(auditReturn(query("/?from=deliveries&operationId=op-1"))?.href, "/admin/deliveries");
  assert.equal(auditReturn(query("/?from=deliveries&operationId=")), undefined);
  assert.equal(auditReturn(query("/?from=deliveries&operationId=../admin")), undefined);
  assert.equal(
    auditReturn(
      query("/?from=tests&action=app.access&target=blog&actor=editor&proof=missing&network=public"),
    )?.href,
    "/admin/tests?app=blog&user=editor&network=public&proof=missing#test-result",
  );
});

test("denial summaries count seven calendar days in the same zone as the audit API", () => {
  const row = { day: "2027-01-01", decision: "denied", count: 2, clientId: "blog" };
  const summary = deniedActivity({
    at: "2026-12-31T16:05:00Z",
    daily: [
      row,
      { ...row, day: "2026-12-26" },
      { ...row, day: "2026-12-25", count: 42 },
      { ...row, decision: "allowed", count: 8 },
      { ...row, clientId: null, count: 1 },
    ],
  });
  assert.equal(summary.total, 5);
  assert.equal(summary.since, "2026-12-25T16:00:00.000Z");
  assert.deepEqual(summary.apps, [
    ["blog", 4],
    [null, 1],
  ]);
  assert.deepEqual(
    summary.days.map(([, count]) => count),
    [2, 0, 0, 0, 0, 0, 3],
  );
});
