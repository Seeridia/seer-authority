import type { Profile } from "./sections";

export type ProfileUpdate = Pick<
  Profile,
  "name" | "username" | "version" | "avatar" | "loginAlerts"
>;
export type ProfileEdit = { name: string; username: string; avatar: string | null };
export type ProfileChange = Partial<ProfileEdit> & { loginAlerts?: boolean };
export const profileFields = { name: "显示名称", username: "用户名", avatar: "头像" };

export function publicFields(profile: ProfileUpdate): ProfileEdit {
  return { name: profile.name, username: profile.username ?? "", avatar: profile.avatar };
}

export function profileChanges(profile: ProfileUpdate, edit: ProfileEdit) {
  const changes: Partial<ProfileEdit> = {};
  if (edit.name.trim() !== profile.name) changes.name = edit.name.trim();
  const username = edit.username.trim().toLowerCase();
  if (username !== (profile.username ?? "")) changes.username = username;
  if (edit.avatar !== profile.avatar) changes.avatar = edit.avatar;
  return changes;
}

// Merge only the fields the user edited. An unrelated update (including
// a login-alert toggle) must never restore stale values in the next PATCH.
export function reconcileProfile(base: ProfileUpdate, edit: ProfileEdit, latest: ProfileUpdate) {
  const local = profileChanges(base, edit);
  const previous = publicFields(base);
  const next = publicFields(latest);
  const conflicts = (Object.keys(local) as (keyof ProfileEdit)[]).filter(
    (key) => previous[key] !== next[key] && local[key] !== next[key],
  );
  return { edit: { ...next, ...local }, conflicts };
}
