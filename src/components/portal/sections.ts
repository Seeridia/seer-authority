import type { LoginConnection } from "../identity-ui";
import type { Verification } from "../verification";

export const sections = {
  overview: "首页",
  apps: "我的应用",
  security: "登录与安全",
  sessions: "设备与会话",
  consents: "资料授权",
  activity: "账户活动",
  profile: "个人资料",
};
export type Section = keyof typeof sections;

export type AccountConnection = LoginConnection & { bound: boolean; enabled: boolean };

export type Profile = {
  name: string;
  username: string | null;
  email: string;
  version: string;
  context: string;
  admin: boolean;
  confirmed: boolean;
  mail: boolean;
  changing: boolean;
  mfa: boolean;
  verification: Verification;
  password: boolean;
  connections: AccountConnection[];
  recentExternal: boolean;
  recentGithub: boolean;
  recentEmail: boolean;
  loginAlerts: boolean;
  passkeys: number;
  createdAt: string;
  avatar: string | null;
};

export function hasBackup(profile: Profile, target: string) {
  return (
    profile.password ||
    profile.passkeys > 0 ||
    (profile.confirmed && profile.mail) ||
    profile.connections.some(({ id, bound, enabled }) => id !== target && bound && enabled)
  );
}

export function soleConnection(profile: Profile) {
  return profile.connections.find(
    ({ id, bound, enabled }) => bound && enabled && !hasBackup(profile, id),
  );
}

export type Device = {
  label: string;
  current: boolean;
  id: string;
  createdAt: string;
  expiresAt: string;
  apps: DeviceApp[];
};

export type DeviceApp = { id: string; name: string; application: string | null; createdAt: string };
export type Client = {
  iconPixels?: string | null;
  environment: string;
  id: string;
  name: string;
  entry: string | null;
  application: string;
  favorite: boolean;
  lastUsedAt: string | null;
  privateRequired: boolean;
  proofRequired: boolean;
  status: "available" | "private" | "verification";
};
export type Consent = {
  clientId: string;
  name: string;
  host: string | null;
  application: string | null;
  scopes: string[];
  updatedAt: string;
  version: string;
};

export type Activity = {
  id: string;
  action: string;
  title: string;
  description: string;
  decision: "allowed" | "denied";
  device: string | null;
  method: string | null;
  createdAt: string;
};
export type ActivityPage = { items: Activity[]; next: string | null };
