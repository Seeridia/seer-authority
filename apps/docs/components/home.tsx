import { ArrowRight, ArrowUpRight, BookOpen, Boxes, Braces, FileCode2, KeyRound, Network, Rocket, ScrollText, Server, SquareTerminal, UserRoundCog, Wrench } from "lucide-react";
import { url, version, type Lang, type NavPage } from "@/lib/navigation";
import { Illustration } from "./illustration";

export const icons = {
  start: Rocket, quickstarts: KeyRound, oidc: Network, components: Boxes, sdk: FileCode2,
  reference: Braces, "self-host": Server, manage: UserRoundCog, troubleshooting: Wrench, releases: ScrollText,
};

export function Home({ lang, pages }: { lang: Lang; pages: NavPage[] }) {
  const zh = lang === "zh";
  const routes = [
    ["quickstarts", zh ? "给网站加登录" : "Add sign-in to a site", zh ? "按技术栈获取接入代码和验证步骤。" : "Pick a frontend and backend for a tailored guide."],
    ["self-host", zh ? "自托管身份中心" : "Host your own issuer", zh ? "使用 Docker Compose 部署独立实例。" : "Deploy your own instance with Docker Compose."],
    ["oidc", zh ? "使用已有 OIDC 客户端" : "Use an OIDC client", zh ? "配置发现地址、授权码流程和 PKCE。" : "Configure discovery, authorization code and PKCE."],
  ] as const;
  return (
    <main id="main" className="container home">
      <section className="hero">
        <div>
          <a className="version" href={url(lang, "releases")}>v{version} <span/> {zh ? "公开预览" : "Public preview"}</a>
          <h1>SEER Authority</h1>
          <p>{zh ? "开源的统一身份认证中心。为网站接入单点登录，或自托管 OpenID Connect 服务。" : "An open source identity provider. Add single sign-on to your site or run OpenID Connect on your own infrastructure."}</p>
          <div className="actions">
            <a className="button primary" href={url(lang, "quickstarts")}>{zh ? "选择接入路径" : "Choose your stack"} <ArrowRight size={17}/></a>
            <a className="button" href={url(lang, "start")}><SquareTerminal size={18}/>{zh ? "本地体验" : "Run the demo"}</a>
          </div>
        </div>
        <Illustration/>
      </section>
      <h2>{zh ? "从这里开始" : "Get started"}</h2>
      <div className="routes">
        {routes.map(([slug, title, description]) => {
          const Icon = icons[slug];
          return <a key={slug} href={url(lang, slug)}>
            <span className="route-icon"><Icon size={23}/></span><ArrowUpRight className="arrow" size={19}/>
            <h3>{title}</h3><p>{description}</p>
          </a>;
        })}
      </div>
      <h2>{zh ? "按主题浏览" : "Browse by topic"}</h2>
      <div className="topics">
        {pages.filter(({ slug }) => !["start", "quickstarts", "self-host", "oidc"].includes(slug)).map(({ slug, title, description }) => {
          const Icon = icons[slug as keyof typeof icons] ?? BookOpen;
          return <a key={slug} href={url(lang, slug)}>
            <Icon size={21}/><div><h3>{title}</h3><p>{description}</p></div><ArrowRight className="arrow" size={16}/>
          </a>;
        })}
      </div>
    </main>
  );
}
