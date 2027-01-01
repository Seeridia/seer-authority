import assert from "node:assert/strict";
import { test } from "node:test";
import { profileChanges, publicFields, reconcileProfile } from "@/components/portal/profile-edit";

const profile = {
  name: "Alice",
  username: "reader",
  avatar: null,
  version: "v1",
  loginAlerts: false,
};

test("Profile · a lost response can be confirmed without a second write", () => {
  const input = { ...publicFields(profile), username: "  BLOG_EDITOR  " };
  const saved = { ...profile, username: "blog_editor", version: "v2" };
  const result = reconcileProfile(profile, input, saved);
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(profileChanges(saved, result.edit), {});
});

test("Profile · saving a preference keeps unsaved fields and other tabs' changes", () => {
  const input = { ...publicFields(profile), name: "Lin" };
  const latest = { ...profile, avatar: "new", loginAlerts: true, version: "v2" };
  const result = reconcileProfile(profile, input, latest);
  assert.deepEqual(result.edit, { name: "Lin", username: "reader", avatar: "new" });
  assert.deepEqual(result.conflicts, []);
  assert.deepEqual(profileChanges(latest, result.edit), { name: "Lin" });
});

test("Profile · a concurrent edit of the same field needs an explicit choice", () => {
  const input = { name: "Lin", username: "writer", avatar: "new" };
  const latest = { ...profile, name: "Wu", avatar: "other", version: "v2" };
  const result = reconcileProfile(profile, input, latest);
  assert.deepEqual(result.conflicts, ["name", "avatar"]);
  assert.deepEqual(result.edit, input);
});
