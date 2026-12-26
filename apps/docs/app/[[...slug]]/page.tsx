import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { navigation, readPage } from "@/lib/source";
import { authority, languages, prefix, route, sdk, slugs, url, version } from "@/lib/navigation";
import { Controls } from "@/components/controls";
import { Home } from "@/components/home";
import { Article, Sidebar } from "@/components/article";
import type { Params } from "./layout";

export const dynamicParams = false;

export function generateStaticParams() {
  return languages.flatMap((lang) => ["", ...slugs].map((slug) => ({
    slug: [lang === "en" ? "en" : "", slug].filter(Boolean),
  })));
}

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { lang, path } = route((await params).slug);
  const zh = lang === "zh";
  if (path && !slugs.includes(path)) notFound();
  const data = path ? readPage(lang, path) : {
    title: zh ? "开发者文档" : "Developer documentation",
    description: zh ? "接入单点登录，配置 OIDC 客户端或自托管 SEER Authority。" : "Add single sign-on, connect an OIDC client or self-host SEER Authority.",
  };
  return { title: data.title + " · SEER Authority", description: data.description };
}

export default async function Page({ params }: { params: Params }) {
  const { lang, path } = route((await params).slug);
  const zh = lang === "zh";
  if (path && !slugs.includes(path)) notFound();
  const pages = navigation(lang);
  const sidebar = <Sidebar lang={lang} path={path} pages={pages}/>;
  const nav = [["", zh ? "文档" : "Docs"], ["quickstarts", zh ? "接入指南" : "Quickstarts"], ["self-host", zh ? "自托管" : "Self-host"], ["sdk", "SDK"]];
  return <>
    <a className="skip" href="#main">{zh ? "跳到正文" : "Skip to content"}</a>
    <header>
      <div className="container header-inner">
        <a className="brand" href={url(lang)} aria-label="SEER Authority">
          <img src={prefix + "/mark.svg"} alt="" width="33" height="33"/>SEER<span>Authority</span>
        </a>
        <nav aria-label={zh ? "主导航" : "Main"} className="top-nav">
          {nav.map(([slug, name]) => <a key={slug} href={url(lang, slug)} aria-current={slug === path ? "page" : undefined}>{name}</a>)}
        </nav>
        <Controls lang={lang} path={path}>{sidebar}</Controls>
      </div>
    </header>
    {path ? <Article lang={lang} path={path} pages={pages} sidebar={sidebar}/> : <Home lang={lang} pages={pages}/>}
    <footer className="container">
      <span>SEER Authority v{version}</span>
      <a href={authority}>Authority</a><a href={sdk}>SDK</a>
      {process.env.NODE_ENV === "production" ? <>
        <a href={prefix + "/licenses/LICENSE"}>Apache-2.0</a>
        <a href={prefix + "/licenses/NOTICE"}>NOTICE</a>
        <a href={prefix + "/licenses/THIRD-PARTY.txt"}>{zh ? "第三方许可" : "Third-party licenses"}</a>
      </> : <span>Apache-2.0</span>}
    </footer>
  </>;
}
