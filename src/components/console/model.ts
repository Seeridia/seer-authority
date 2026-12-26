import type { ReactNode } from "react";

export const nav = {
  overview: "概览",
  users: "用户与群组",
  policies: "访问策略",
  sets: "规则组",
  tests: "策略测试",
  settings: "设置",
  setup: "添加应用",
  groups: "用户组",
  clients: "应用",
  audit: "活动记录",
  deliveries: "操作与通知",
};
export type Section = keyof typeof nav;
export type User = {
  id: string;
  name: string;
  username: string | null;
  email: string | null;
  groups: string[];
  lastLoginAt: string | null;
  activeSessions: number;
  emailVerified: boolean;
  admin: boolean;
  mfa: boolean;
  status: "active" | "disabled";
  version: number;
  createdAt: string;
};
export type Detail = User & { hasPassword: boolean; github: boolean; passkeys: number };
export type Device = {
  id: string;
  label: string;
  current: boolean;
  createdAt: string;
  expiresAt: string;
};
export type Group = {
  key: string;
  name: string;
  version: number;
  members: number;
  clients: { id: string; name: string | null; enabled: boolean }[];
};
export type Admin = {
  name: string;
  userId: string;
  expiresAt: string;
  formContext: string;
  verifiedAt: string | null;
};
export type Page<T> = { items: T[]; nextCursor: string | null; total: number };
export type Event = {
  id: string;
  actor: string | null;
  actorName: string | null;
  target: string | null;
  targetName: string | null;
  resource: string | null;
  resourceName: string | null;
  action: string;
  at: string;
  decision: "allowed" | "denied" | "pending" | "failed";
  reason: string;
  requestId: string;
  operationId: string | null;
};
export type Metrics = {
  updatedAt: string;
  unknown: number;
  failedClients: { clientId: string; name: string | null; count: number }[];
  daily: { day: string; allowed: number; denied: number }[];
  recent: Event[];
  latest: Event[];
  weekStart: string;
  unconfirmed: number;
  inactive: number;
  deniedApps: number;
  denials: number;
  activeUsers: number;
  active: number;
  users: number;
  failed: number;
  missingMfa: number;
  failures: number;
  enabled: number;
  since: string;
};
export type AppConfig = {
  application: string;
  name: string;
  group: string | null;
  scopes: string[];
  purpose: "reader" | "admin";
  callbacks: string[];
  private: boolean;
  listed: boolean;
};
export type Client = {
  id: string;
  application: string | null;
  environment: string;
  managed: boolean;
  configured: boolean;
  canEnable: boolean;
  purpose: "reader" | "admin";
  group: string | null;
  name: string | null;
  private: boolean;
  enabled: boolean;
  version: number;
  operationId: string | null;
  listed: boolean;
  requiresMfa: boolean;
  lastRotationAt: string | null;
  lastDeliveryAt: string | null;
  requiresReadback: boolean;
  delivery: "external" | "pending" | "ready";
  scopes: string[] | null;
  redirectUris: string[];
};
export type Apps = { issuer: string; items: Client[]; catalog: AppConfig[] };
export type Command = {
  title: string;
  summary: string;
  review?: ReactNode;
  accept?: string;
  back?: string;
  path: string;
  method: "PUT" | "DELETE" | "POST" | "PATCH";
  body?: object;
  version?: number;
  danger?: boolean;
  success: string;
  after?: (result: Result) => void;
};
export type Result = {
  clientId?: string;
  operationId?: string;
  requestId?: string;
  delivery?: string;
  applicationLogout?: string;
};
export const eventNames: Record<string, string> = {
  "policy.publish": "发布策略",
  "policy.tests": "修改测试用例",
  "client.signout": "退出应用",
  "app.access": "访问应用",
  login: "登录",
  "admin.session": "进入管理端",
  "admin.logout": "退出管理会话",
  "admin.proof": "确认管理操作",
  "user.disable": "停用账户",
  "user.enable": "启用账户",
  "role.grant": "授予管理员角色",
  "role.revoke": "移除管理员角色",
  "member.update": "调整用户组成员",
  "member.add": "加入用户组",
  "member.remove": "移出用户组",
  "session.revoke": "撤销设备会话",
  "profile.update": "修改个人资料",
  "consent.withdraw": "撤销应用授权",
  "client.create": "登记应用",
  "client.delivery": "交付应用凭据",
  "client.update": "更新应用配置",
  "client.rotate": "轮换应用密钥",
  "group.create": "创建用户组",
  "group.rename": "重命名用户组",
  "notice.delivery": "投递撤权通知",
  "notice.retry": "重新投递",
  "account.recovery": "账户恢复",
  "account.register": "注册账户",
  "password.reset": "找回密码",
  "password.change": "更新密码",
  "email.request": "申请更换邮箱",
  "email.cancel": "取消更换邮箱",
  "email.confirm": "确认新邮箱",
  "factor.activate": "启用验证器",
  "factor.codes": "更新恢复码",
  "github.link": "绑定 GitHub",
  "github.unlink": "解除 GitHub 绑定",
  "passkey.add": "添加通行密钥",
  "passkey.remove": "移除通行密钥",
  "session.revoke-all": "退出全部设备",
  "signing.init": "初始化签名密钥",
  "signing.stage": "预发布签名公钥",
  "signing.republish": "重新发布签名公钥",
  "signing.activate": "启用签名密钥",
  "signing.retire": "退役签名密钥",
  signout: "退出登录",
  "session.revoke-self": "退出设备",
};
export const decisions = {
  allowed: "成功",
  denied: "已拦截",
  pending: "待核实",
  failed: "失败",
};
export const reasons: Record<string, string> = {
  invalid_credentials: "登录凭据有误",
  invalid_factor: "验证器校验未通过",
  rate_limited: "请求过于频繁",
  invalid_code: "验证码有误或已使用",
  applied: "变更已提交",
  restored: "恢复账户访问",
  access_removed: "已收回访问权限",
  security_review: "安全复核",
  verified: "验证已通过",
  recent_verification: "已使用本次管理会话的近期验证",
  closed: "管理会话已关闭",
  delivery_required: "等待凭据交付",
  confirmed: "已确认交付",
  delivery_abandoned: "交付已终止",
  readback_required: "等待核验",
  retry_exhausted: "已达到重试上限",
  access_denied: "权限不足",
  signed_in: "已完成身份验证",
  factor_verified: "双重验证通过",
  version_conflict: "版本不一致",
};
export const scopeNames: Record<string, string> = {
  openid: "身份标识",
  profile: "个人资料",
  email: "邮箱",
  groups: "用户组",
};
export function short(value?: string | null) {
  return value && value.length > 16 ? `${value.slice(0, 7)}…${value.slice(-5)}` : value;
}

export type Notifications = { total: number; confirmed: number; failed: number; pending: number };
export type Operation = {
  id: string;
  state: "done" | "pending" | "failed" | "unknown";
  action: string;
  target: string;
  createdAt: string;
  notifications: Notifications;
};
export type Delivery = {
  id: string;
  clientId: string;
  clientName: string | null;
  operationId: string | null;
  attempts: number;
  version: number;
  due: string;
  createdAt: string;
};
export function clock(value: string, seconds = false) {
  return new Date(value).toLocaleTimeString("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    second: seconds ? "2-digit" : undefined,
    hourCycle: "h23",
  });
}
export function day(value: string, weekday = false) {
  const date = new Date(value);
  if (!Number.isFinite(date.getTime())) return "日期无效";
  const local = new Date(date.getTime() + 8 * 3600_000);
  const label = `${local.getUTCMonth() + 1} 月 ${local.getUTCDate()} 日`;
  return weekday ? `${label}，星期${"日一二三四五六"[local.getUTCDay()]}` : label;
}
export function groupLabel(groups: Group[] | undefined, key: string) {
  return groups?.find((group) => group.key === key)?.name ?? key;
}
