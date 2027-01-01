// Console-only diagnostic. Token-authenticated clients receive the public delivery state.
export type CredentialIssue =
  | "approval_expired"
  | "approval_changed"
  | "registration_changed"
  | "delivery_abandoned"
  | "service_unavailable";

/** Grants are shared by the editor, management handlers and generated reference. */
export const scopeNames = {
  "apps:read": "查看应用配置",
  "apps:write": "修改应用配置",
  "apps:delete": "删除应用",
  "apps:rotate": "申请轮换应用密钥",
  "policies:read": "读取访问策略",
  "policies:write": "编辑策略测试",
  "policies:publish": "发布访问策略",
  "users:read": "查看用户",
  "users:write": "停用或启用用户",
  "users:roles": "更改管理员身份",
  "groups:read": "查看权限组",
  "groups:write": "管理权限组与成员",
  "sessions:read": "查看登录设备",
  "sessions:revoke": "结束登录会话",
  "audit:read": "查看活动记录",
  "settings:read": "查看平台设置",
  "settings:write": "修改平台设置",
} as const;
export type Scope = keyof typeof scopeNames;
export const allScopes = Object.keys(scopeNames) as [Scope, ...Scope[]];
export const appScopes = allScopes.filter(
  (s) => s.startsWith("apps:") || s.startsWith("policies:") || s.startsWith("sessions:"),
);
export const presets: Record<"read" | "apps" | "full", Scope[]> = {
  read: ["apps:read", "policies:read", "users:read", "groups:read"],
  apps: ["apps:read", "apps:write", "policies:read"],
  full: allScopes,
};
export type TokenMode = "confirm" | "automatic";
export type TokenConfig = {
  name: string;
  mode: TokenMode;
  scopes: Scope[];
  apps: string[] | null;
  networks: string[];
};
export type TokenView = TokenConfig & {
  id: string;
  suffix: string;
  version: number;
  createdAt: string;
  expiresAt: string | null;
  previousUntil: string | null;
  lastUsedAt: string | null;
  pending: number;
  status: "active" | "paused" | "revoked" | "expired" | "invalid";
};
export type TokenList = {
  items: TokenView[];
  apps: { id: string; name: string }[];
  allowPermanent: boolean;
  allowNetworks: boolean;
};
export type Approval = {
  id: string;
  method: string;
  path: string;
  action: string;
  target: string;
  version: number | null;
  body: Record<string, unknown> | null;
  expiresAt: string;
  source: string;
  inputHash: string;
};
export type TokenDetail = TokenList & {
  token: TokenView;
  approvals: Approval[];
  recent: {
    id: string;
    at: string;
    action: string;
    target: string | null;
    decision: string;
    reason: string;
    source: string | null;
  }[];
};
/** Names and ordering do not change what a client can do. */
export function sameAccess(left: TokenConfig, right: TokenConfig) {
  const same = (a: string[] | null, b: string[] | null) =>
    a === null || b === null
      ? a === b
      : a.length === b.length && new Set([...a, ...b]).size === a.length;
  return (
    left.mode === right.mode &&
    same(left.apps, right.apps) &&
    same(left.networks, right.networks) &&
    same(left.scopes, right.scopes)
  );
}
export function applicable(scopes: Scope[], apps: string[] | null) {
  return apps === null ? scopes : scopes.filter((s) => appScopes.includes(s));
}
export function presetName(scopes: Scope[], apps: string[] | null) {
  for (const name of ["read", "apps", "full"] as const) {
    const list = applicable(presets[name], apps);
    if (list.length === scopes.length && list.every((s) => scopes.includes(s))) return name;
  }
  return "custom";
}
export const tokenPattern = /^seer_pat_[\w-]{43}$/;
