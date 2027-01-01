import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { paths, readPage, translatedHeadings } from "@/lib/source";
import { authority, authorityVersion, languages, prefix, route, sdk } from "@/lib/navigation";
import { VersionNotice, VersionProvider } from "@/components/preferences";
import { Controls } from "@/components/controls";
import { Home } from "@/components/home";
import { Article, Sidebar } from "@/components/article";
import type { Params } from "./layout";

export const dynamicParams = false;

export function generateStaticParams() {
  return languages.flatMap((lang) => ["", ...paths].map((slug) => ({
    slug: [lang === "en" ? "en" : "", ...slug.split("/")].filter(Boolean),
  })));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang, path } = route((await params).slug);
  const zh = lang === "zh";
  if (path && !paths.includes(path)) notFound();
  const data = path ? readPage(lang, path) : {
    title: zh ? "开发者文档" : "Developer documentation",
    description: zh ? "接入单点登录，配置 OIDC 客户端或自托管 SEER Authority。" : "Add single sign-on, connect an OIDC client or self-host SEER Authority.",
  };
  return { title: data.title + " · SEER Authority", description: data.description };
}

export default async function Page({ params }: { params: Params }) {
  const { lang, path } = route((await params).slug);
  const zh = lang === "zh";
  if (path && !paths.includes(path)) notFound();
  return <VersionProvider path={path}>
    <a className="skip" href="#main">{zh ? "跳到正文" : "Skip to content"}</a>
    <Controls lang={lang} path={path} anchors={translatedHeadings(lang, path)}><Sidebar lang={lang} path={path} mobile/></Controls>
    <VersionNotice lang={lang}/>
    {path ? <Article lang={lang} path={path}/> : <Home lang={lang}/>}
    <footer className="container">
      <span>SEER Authority v{authorityVersion}</span>
      <a href={authority}>Authority</a><a href={sdk}>SDK</a>
      {process.env.NODE_ENV === "production" ? <>
        <a href={prefix + "/licenses/LICENSE"}>Apache-2.0</a>
        <a href={prefix + "/licenses/NOTICE"}>NOTICE</a>
        <a href={prefix + "/licenses/THIRD-PARTY.txt"}>{zh ? "第三方许可" : "Third-party licenses"}</a>
      </> : <span>Apache-2.0</span>}
    </footer>
  </VersionProvider>;
}
