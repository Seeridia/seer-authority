import { DocLink } from "./preferences";
import { label, url, type Lang } from "@/lib/navigation";
import { Illustration } from "./illustration";
import { Asset } from "./asset";

const stacks = [
  [["React", "react-express"], ["Vue", "vue"], ["Svelte", "svelte-fastify"], ["Next.js", "react-next"], ["Nuxt", "vue-nuxt"]],
  [["Express", "react-express"], ["FastAPI", "react-fastapi"], ["Fastify", "svelte-fastify"], ["Hono", "browser-hono"]],
];

export function Home({ lang }: { lang: Lang }) {
  const zh = lang === "zh";
  const routes = [
    ["identity", "fingerprint", zh ? "身份认证" : "Authentication", zh ? "注册、登录与账户关联" : "Registration, sign-in and account linking"],
    ["access", "shield", label(lang, "access"), zh ? "谁可以进入你的应用" : "Who can access your app"],
    ["components", "panels", zh ? "界面组件" : "UI components", zh ? "预览登录按钮与账户状态" : "Preview the sign-in button and account states"],
    ["self-host", "server", label(lang, "self-host"), zh ? "安装、配置与升级" : "Installation, setup and upgrades"],
  ];
  return <main id="main" className="home">
    <section className="hero">
      <div className="hero-copy">
        <div className="eyebrow">SEER AUTHORITY    /    DOCS</div>
        <h1>{zh ? "为网站接入 SEER 登录" : "Add SEER sign-in to your site"}</h1>
        <p>{zh ? "选择前端和服务端框架，运行第一个登录示例。" : "Choose a frontend and backend to run your first sign-in example."}</p>
        <div className="actions">
          <DocLink className="button primary" href={url(lang, "quickstarts")}><Asset name="primary-arrow"/>{label(lang, "quickstarts")}</DocLink>
          <DocLink className="button" href={url(lang, "sdk")}>{zh ? "查看 SDK" : "Browse SDKs"}</DocLink>
        </div>
      </div>
      <Illustration/>
    </section>
    <div className="routes">
      {routes.map(([slug, icon, title, desc]) => <DocLink key={slug} href={url(lang, slug)}>
        <div><span className="tile"><Asset name={icon}/></span><Asset name="card-arrow"/></div>
        <h2>{title}</h2><p>{desc}</p>
      </DocLink>)}
    </div>
    <div className="resources">
      <section>
        <div><h2>{zh ? "选择技术栈" : "Choose your stack"}</h2><DocLink href={url(lang, "sdk")}>{zh ? "全部 SDK" : "All SDKs"}</DocLink></div>
        {stacks.map((row, i) => <div key={i} className="actions">{row.map(([name, pair]) =>
          <DocLink key={name} className="button" href={pair === "vue" ? url(lang, "components") + "?frontend=vue" : url(lang, "quickstarts") + "?pair=" + pair}>{name}</DocLink>
        )}</div>)}
      </section>
      <section>
        <h2>{zh ? "常用参考" : "Common references"}</h2>
        {[
          ["reference", "", "GET   /auth/session"],
          ["management", "", zh ? "管理 API 快速开始" : "Management API quickstart"],
          ["management/mcp", "", label(lang, "management/mcp")],
          ["troubleshooting", "#callback", zh ? "排查回调地址不匹配" : "Fix a callback URL mismatch"],
          ["components", "#brand", zh ? "查看品牌资源" : "Explore brand assets"],
          ["components", "#embedded", zh ? "检查同页登录条件" : "Check embedded sign-in availability"],
        ].map(([slug, hash, title]) => <DocLink key={title} href={url(lang, slug) + hash}>{title}<Asset name="right"/></DocLink>)}
      </section>
    </div>
  </main>;
}
