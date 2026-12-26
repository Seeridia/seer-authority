export const sections = {
  overview: "概览",
  profile: "个人资料",
  security: "登录与安全",
  sessions: "设备",
  apps: "应用",
  activity: "账户活动",
};
export type Section = keyof typeof sections;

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
  password: boolean;
  github: boolean;
  githubAvailable: boolean;
  recentGithub: boolean;
  passkeys: number;
  createdAt: string;
  avatar: string | null;
};

export type Device = {
  label: string;
  current: boolean;
  id: string;
  createdAt: string;
  expiresAt: string;
};

export type Client = {
  id: string;
  name: string;
  entry: string;
  application: string;
  environment: string;
  private: boolean;
  requiresMfa: boolean;
};
export type Consent = {
  clientId: string;
  name: string;
  host: string | null;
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
  method: "github" | "passkey" | "password" | null;
  createdAt: string;
};
export type ActivityPage = { items: Activity[]; next: string | null };
