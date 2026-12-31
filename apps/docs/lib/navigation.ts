export type Lang = "zh" | "en";
export const languages: Lang[] = ["zh", "en"];
export const authorityVersion = "0.2.1";
export const previewVersion = "0.5.0";
const previewVersions = [previewVersion, "0.4.1", "0.4.0", "0.3.0"] as const;
export const sdkVersions = [...previewVersions, "0.2.0", "0.1.4", "0.1.0"] as const;
export type PreviewVersion = typeof previewVersions[number];
export type SdkVersion = typeof sdkVersions[number];
export const version: SdkVersion = previewVersion;
export function isPreviewVersion(value: SdkVersion): value is PreviewVersion {
  return previewVersions.some(v => v === value);
}
export const sdkReleases: Record<SdkVersion, { id: string; zh: string; en: string }> = {
  "0.5.0": { id: "unified-registration", zh: "统一应用登记接口", en: "Unified application registration" },
  "0.4.1": { id: "sign-in-messages", zh: "登录与访问提示", en: "Sign-in and access messages" },
  "0.4.0": { id: "layout-release", zh: "登录布局与主题", en: "Sign-in layout and theme" },
  "0.3.0": { id: "management-release", zh: "管理 SDK 预发布版", en: "Management SDK prerelease" },
  "0.2.0": { id: "embedded-release", zh: "同页登录", en: "Embedded sign-in" },
  "0.1.4": { id: "brand-kit", zh: "品牌资源", en: "Brand assets" },
  "0.1.0": { id: "preview-release", zh: "公开预览", en: "Public preview" },
};
export const authority = "https://github.com/Seeridia/seer-authority";
export const sdk = "https://github.com/Seeridia/seer-sdk";
export const prefix = process.env.NEXT_PUBLIC_BASE_PATH ?? "";
export function url(lang: Lang, path = "") {
  return prefix + (lang === "en" ? "/en" : "") + "/" + (path ? path + "/" : "");
}

export const sections = [
  { zh: "开始使用", en: "Getting started", pages: ["quickstarts","frameworks", "sdk", "embedded","examples"] },
  { zh: "身份与应用", en: "Identity and apps", pages: ["identity", "access","protect", "verification"] },
  { zh: "开发参考", en: "Reference", pages: ["components", "reference", "oidc"] },
  { zh: "管理与自动化", en: "Management and automation",
    pages: ["management", "management/api", "management/mcp", "management/sdk", "management/permissions"] },
  { zh: "部署与维护", en: "Operations", pages: ["self-host", "troubleshooting", "releases"] },
  { zh: "更多指南", en: "More guides", pages: ["start", "manage"] },
];
export const labels: Record<string, [string, string]> = {
  examples:["项目示例","Project examples"], frameworks:["选择框架","Choose a framework"], protect:["保护管理页面","Protect an admin page"],
  quickstarts: ["快速开始", "Quickstart"], sdk: ["选择 SDK", "Choose an SDK"],
  identity: ["登录与注册", "Sign-in and registration"], access: ["应用访问", "App access"],
  verification: ["首选验证与安全密钥", "Verification and security keys"],
  management: ["管理 API", "Management API"], "management/api": ["列出应用", "List applications"],
  "management/mcp": ["接入 MCP", "Connect MCP"], "management/sdk": ["管理 SDK", "Management SDK"],
  "management/permissions": ["权限说明", "Permissions"],
  embedded: ["同页登录", "Embedded sign-in"], components: ["登录按钮", "Sign-in components"], reference: ["会话 API", "Session API"],
  oidc: ["OIDC 接入", "OpenID Connect"], "self-host": ["自托管", "Self-host"],
  troubleshooting: ["排查问题", "Troubleshooting"], releases: ["更新日志", "Changelog"],
  start: ["本地体验", "Local demo"], manage: ["管理与应用登记", "Administration"],
};
export const label = (lang: Lang, path: string) => (path.startsWith("management/api/")
  ? ["接口参考", "API reference"] : labels[path])[lang === "zh" ? 0 : 1];
export const slugs = sections.flatMap((section) => section.pages);
export type SearchItem = {
  lang: Lang; slug: string; title: string; id: string; heading: string; body: string;
  identifiers?: string[]; query?: string; version?: SdkVersion;
};
export function route(slug: string[] = []) {
  const lang: Lang = slug[0] === "en" ? "en" : "zh";
  return { lang, path: slug.slice(lang === "en" ? 1 : 0).join("/") };
}
