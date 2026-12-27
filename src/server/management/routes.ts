import type { Scope } from "../../lib/management";

type Endpoint = {
  method: string;
  path: string;
  id: string;
  summary: string;
  scopes: Scope[];
  write?: true;
  list?: true;
  create?: true;
};
export const routes: Endpoint[] = [
  { method: "GET", path: "me", id: "getIdentity", summary: "查看当前身份", scopes: [] },
  {
    method: "GET",
    path: "me/permissions",
    id: "getPermissions",
    summary: "查看令牌权限",
    scopes: [],
  },
  {
    method: "GET",
    path: "apps",
    id: "listApps",
    summary: "列出应用",
    scopes: ["apps:read"],
    list: true,
  },
  { method: "GET", path: "apps/{id}", id: "getApp", summary: "查看应用", scopes: ["apps:read"] },
  {
    method: "POST",
    path: "apps",
    id: "createApp",
    summary: "添加应用",
    scopes: ["apps:write"],
    write: true,
    create: true,
  },
  {
    method: "PATCH",
    path: "apps/{id}",
    id: "updateApp",
    summary: "修改应用配置",
    scopes: ["apps:write"],
    write: true,
  },
  {
    method: "PUT",
    path: "apps/{id}/origins",
    id: "updateAppOrigins",
    summary: "修改应用的嵌入来源",
    scopes: ["apps:write"],
    write: true,
  },
  {
    method: "POST",
    path: "apps/{id}/rotate-secret",
    id: "rotateAppSecret",
    summary: "申请轮换应用密钥",
    scopes: ["apps:rotate"],
    write: true,
  },
  {
    method: "GET",
    path: "apps/{id}/sessions",
    id: "listAppSessions",
    summary: "列出应用会话",
    scopes: ["sessions:read"],
    list: true,
  },
  {
    method: "DELETE",
    path: "apps/{id}/sessions/{sessionId}",
    id: "revokeAppSession",
    summary: "结束指定应用会话",
    scopes: ["sessions:revoke"],
    write: true,
  },
  {
    method: "DELETE",
    path: "apps/{id}",
    id: "deleteApp",
    summary: "删除已停用的应用",
    scopes: ["apps:delete"],
    write: true,
  },
  {
    method: "GET",
    path: "users",
    id: "listUsers",
    summary: "查找用户",
    scopes: ["users:read"],
    list: true,
  },
  { method: "GET", path: "users/{id}", id: "getUser", summary: "查看用户", scopes: ["users:read"] },
  {
    method: "PATCH",
    path: "users/{id}",
    id: "updateUser",
    summary: "修改用户状态",
    scopes: ["users:write"],
    write: true,
  },
  {
    method: "PATCH",
    path: "users/{id}/role",
    id: "updateRole",
    summary: "修改管理员身份",
    scopes: ["users:roles"],
    write: true,
  },
  {
    method: "PUT",
    path: "users/{id}/groups",
    id: "replaceGroups",
    summary: "设置用户的权限组",
    scopes: ["groups:write"],
    write: true,
  },
  {
    method: "GET",
    path: "groups",
    id: "listGroups",
    summary: "列出权限组",
    scopes: ["groups:read"],
    list: true,
  },
  {
    method: "GET",
    path: "groups/{key}",
    id: "getGroup",
    summary: "查看权限组",
    scopes: ["groups:read"],
  },
  {
    method: "POST",
    path: "groups",
    id: "createGroup",
    summary: "创建权限组",
    scopes: ["groups:write"],
    write: true,
    create: true,
  },
  {
    method: "PATCH",
    path: "groups/{key}",
    id: "updateGroup",
    summary: "重命名权限组",
    scopes: ["groups:write"],
    write: true,
  },
  {
    method: "GET",
    path: "groups/{key}/members",
    id: "listMembers",
    summary: "列出组成员",
    scopes: ["groups:read", "users:read"],
    list: true,
  },
  {
    method: "PUT",
    path: "groups/{key}/members/{userId}",
    id: "addMember",
    summary: "添加组成员",
    scopes: ["groups:write"],
    write: true,
  },
  {
    method: "DELETE",
    path: "groups/{key}/members/{userId}",
    id: "removeMember",
    summary: "移除组成员",
    scopes: ["groups:write"],
    write: true,
  },
  {
    method: "GET",
    path: "users/{id}/sessions",
    id: "listSessions",
    summary: "查看登录设备",
    scopes: ["sessions:read"],
    list: true,
  },
  {
    method: "DELETE",
    path: "users/{id}/sessions",
    id: "revokeSessions",
    summary: "结束用户的所有会话",
    scopes: ["sessions:revoke"],
    write: true,
  },
  {
    method: "DELETE",
    path: "users/{id}/sessions/{deviceId}",
    id: "revokeSession",
    summary: "结束指定会话",
    scopes: ["sessions:revoke"],
    write: true,
  },
  {
    method: "GET",
    path: "policies",
    id: "getPolicies",
    summary: "查看访问策略和测试",
    scopes: ["policies:read"],
  },
  {
    method: "PUT",
    path: "policies",
    id: "publishPolicies",
    summary: "发布访问策略",
    scopes: ["policies:publish"],
    write: true,
  },
  {
    method: "PUT",
    path: "policies/tests",
    id: "updateTests",
    summary: "更新策略测试",
    scopes: ["policies:write"],
    write: true,
  },
  {
    method: "POST",
    path: "policies/simulate",
    id: "simulateAccess",
    summary: "模拟访问",
    scopes: ["policies:read", "users:read"],
  },
  {
    method: "POST",
    path: "policies/explain",
    id: "explainAccess",
    summary: "解释访问结果",
    scopes: ["policies:read", "users:read"],
  },
  {
    method: "GET",
    path: "audit-events",
    id: "listAuditEvents",
    summary: "查询活动记录",
    scopes: ["audit:read"],
    list: true,
  },
  {
    method: "GET",
    path: "settings",
    id: "getSettings",
    summary: "查看平台设置",
    scopes: ["settings:read"],
  },
  {
    method: "PATCH",
    path: "settings",
    id: "updateSettings",
    summary: "更改默认验证方式",
    scopes: ["settings:write"],
    write: true,
  },
  {
    method: "GET",
    path: "operations/{id}",
    id: "getOperation",
    summary: "查看操作状态",
    scopes: [],
  },
];
const matchers = routes.map((route) => ({
  route,
  pattern: new RegExp("^" + route.path.replace(/\{\w+\}/g, "[A-Za-z0-9_-]{1,128}") + "$"),
}));
export function endpoint(method: string, path: string) {
  return matchers.find((m) => m.route.method === method && m.pattern.test(path))?.route;
}
export type Route = Endpoint;
export function authorized(route: Route, path: string, scopes: Scope[], apps: string[] | null) {
  if (!route.scopes.every((s) => scopes.includes(s))) return false;
  if (apps === null || !route.scopes.length) return true;
  const [group, id] = path.split("/");
  if (group === "apps") return id ? apps.includes(id) : route.id === "listApps";
  return group === "policies" && route.scopes.every((s) => s.startsWith("policies:"));
}
