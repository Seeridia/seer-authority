export type Lang = "zh" | "en";
export const languages: Lang[] = ["zh", "en"];
export const version = "0.1.0";
export const authority = "https://github.com/Seeridia/seer-authority-oss";
export const sdk = "https://github.com/Seeridia/seer-sdk";
export const prefix = process.env.NEXT_PUBLIC_BASE_PATH ?? "";

export function url(lang: Lang, path = "") {
  return prefix + (lang === "en" ? "/en" : "") + "/" + (path ? path + "/" : "");
}

export const sections = [
  { zh: "开始使用", en: "Getting started", pages: ["start", "quickstarts", "oidc"] },
  { zh: "应用开发", en: "Development", pages: ["sdk", "components", "reference"] },
  { zh: "部署与运维", en: "Operations", pages: ["self-host", "manage", "troubleshooting", "releases"] },
];
export const slugs = sections.flatMap((section) => section.pages);
export type NavPage = { slug: string; title: string; description: string };
export type SearchItem = { lang: Lang; slug: string; title: string; id: string; heading: string; body: string; query?: string };

export function route(slug: string[] = []) {
  const lang: Lang = slug[0] === "en" ? "en" : "zh";
  return { lang, path: slug.slice(lang === "en" ? 1 : 0).join("/") };
}
