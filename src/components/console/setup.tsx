"use client";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Brand } from "@/components/brand";
import { Button } from "@/components/ui/button";
import { Loading, Notice, useResource } from "@/components/workspace";
import { effective } from "@/lib/policy";
import { CopyValue, Panel, type Snapshot, Tabs, Title } from "./blocks";
import { ClientEditor } from "./client-editor";
import { Details } from "./common";
import type { Apps, Group } from "./model";
import { useAdmin } from "./proof";

const steps = ["添加应用", "选择技术栈", "连接开发环境", "安装 SDK", "检查接入"];
export function Setup({ data }: { data: Snapshot }) {
  const query = useSearchParams();
  const [id, select] = useState(query.get("app") ?? "");
  const app = data.apps.find((a) => a.id === id);
  const { revision, refresh } = useAdmin();
  const list = useResource<Apps>("admin/clients", revision);
  const groups = useResource<{ items: Group[] }>("admin/groups", revision);
  const [show, form] = useState(false);
  const [step, go] = useState(id ? 1 : 0);
  const [front, ui] = useState("React");
  const [back, api] = useState("Express");
  const [mode, choose] = useState(
    app && effective(data.book, app).origins.length ? "同页登录" : "托管登录",
  );
  const [theme, tone] = useState("品牌色");
  const [called, check] = useState("");
  const [view, preview] = useState("标准");
  const item = list.data?.items.find((x) => x.id === id);
  if (!list.data) return <Loading {...list} />;
  const apps = list.data;
  const embedded = mode === "同页登录";
  const b = app && effective(data.book, app);
  const origin = app?.redirects[0] ? new URL(app.redirects[0]).origin : "";
  const frame = b?.origins.includes(origin) && !!data.frameOrigin;
  const ready =
    !!app?.enabled &&
    !!item &&
    !!origin &&
    (!embedded || frame) &&
    item?.delivery !== "pending" &&
    !!(
      b?.order.some((id) =>
        data.book.rules.some((rule) => rule.id === id && rule.effect === "allow"),
      ) ||
      b?.fallback ||
      b?.registeredGroup
    );
  const server =
    back === "FastAPI"
      ? "from seer_authority import create_auth, SQLiteStore\nauth = create_auth(store=SQLiteStore('sessions.sqlite'))\nauth.install(app)"
      : "import { createAuth } from '@seeridia/authority-server/" +
        back.toLowerCase() +
        "'\nconst auth = createAuth()\n" +
        (back === "Express"
          ? "app.use('/auth', auth.router())"
          : back === "Hono"
            ? "app.all('/auth/*', auth.handler())"
            : "await app.register(auth.plugin())");
  const pkg = "@seeridia/authority" + (front === "JavaScript" ? "" : "-" + front.toLowerCase());
  const loginMode = embedded ? "embedded" : "redirect";
  const component =
    front === "React"
      ? "import { AuthProvider, SignInButton } from '@seeridia/authority-react'\nexport function Login() {\n  return <AuthProvider><SignInButton mode=\"" +
        loginMode +
        '" locale="zh-CN" /></AuthProvider>\n}'
      : front === "Vue"
        ? "import { createApp, h } from 'vue'\nimport { SeerAuth, SignInButton } from '@seeridia/authority-vue'\ncreateApp({render: () => h(SignInButton,{ mode: '" +
          loginMode +
          "', locale: 'zh-CN' })}).use(SeerAuth).mount('#login')"
        : front === "Svelte"
          ? "<script>\n  import { SignInButton } from '@seeridia/authority-svelte'\n</script>\n<SignInButton mode=\"" +
            loginMode +
            '" locale="zh-CN" />'
          : front === "JavaScript"
            ? "import { mountSignIn } from '@seeridia/authority'\nmountSignIn(document.querySelector('#login'), { mode: '" +
              (embedded ? "embedded" : "redirect") +
              "', locale: 'zh-CN' })"
            : "import { SignInButton } from '" +
              pkg +
              "'\n\n<SignInButton mode=\"" +
              (embedded ? "embedded" : "redirect") +
              '" locale="zh-CN" />';
  const title =
    step === 4 && called
      ? ready
        ? "登记信息已检查"
        : "接入配置尚未完成"
      : (steps[step] ?? "添加应用");
  const available = apps.catalog.filter(
    (a) => !apps.items.some((x) => x.application === a.application),
  );
  return (
    <>
      <Title title={title} sub={(app?.name ?? "新应用") + "　/　" + (step + 1) + " 步，共 5 步"} />
      <div className="sa-tabs">
        {steps.map((name, i) => (
          <button
            key={name}
            type="button"
            aria-current={step === i}
            disabled={i > 0 && !app}
            onClick={() => go(i)}
          >
            {name}
          </button>
        ))}
      </div>
      <div className="sa-split">
        <Panel title={["应用信息", "前端和服务端", "登记信息", "安装命令", "接入检查"][step] ?? ""}>
          {step === 0 && (
            <>
              <label>
                选择应用
                <select
                  value={id}
                  onChange={(e) => {
                    select(e.target.value);
                    check("");
                  }}
                >
                  <option value="">选择已登记应用</option>
                  {data.apps.map((a) => (
                    <option value={a.id} key={a.id}>
                      {a.name}
                    </option>
                  ))}
                </select>
              </label>
              <Button variant="outline" onClick={() => form(true)}>
                登记新应用
              </Button>
              <h2>接入方式</h2>
              {["同页登录", "托管登录", "标准 OIDC", "访问网关"].map((x) => (
                <label key={x}>
                  <input name="flow" type="radio" checked={mode === x} onChange={() => choose(x)} />
                  {x}
                </label>
              ))}
            </>
          )}
          {step === 1 && (
            <>
              <h2>前端</h2>
              <Tabs items={["React", "Vue", "Svelte", "JavaScript"]} value={front} onChange={ui} />
              <h2>服务端</h2>
              <Tabs items={["Express", "Fastify", "Hono", "FastAPI"]} value={back} onChange={api} />
              <p>Next.js 和 Nuxt 项目可以使用全栈适配包。</p>
              <CopyValue value="npm install @seeridia/authority-next" />
              <CopyValue value="npm install @seeridia/authority-nuxt" />
            </>
          )}
          {step === 2 && app && (
            <>
              <CopyValue
                value={[
                  "SEER_ISSUER=" + data.issuer,
                  "SEER_APP_URL=" + origin,
                  "SEER_CLIENT_ID=" + app.id,
                  "SEER_CLIENT_SECRET=",
                  ...(embedded ? ["SEER_FRAME_ORIGIN=" + (data.frameOrigin ?? "")] : []),
                ].join("\n")}
              />
              <p>只在服务端填写密钥。请勿提交到仓库。</p>
              <a href="/admin/deliveries">查看密钥交付</a>
              {app.redirects.map((uri) => (
                <CopyValue value={uri} key={uri} />
              ))}
              {embedded && <a href={"/admin/clients/" + id + "?tab=config"}>登记嵌入来源</a>}
            </>
          )}
          {step === 3 &&
            (mode === "标准 OIDC" || mode === "访问网关" ? (
              <>
                <p>配置发现地址、客户端 ID 和回调地址。回调地址必须与登记值完全一致。</p>
                <CopyValue value={data.issuer + "/.well-known/openid-configuration"} />
                <CopyValue value={app?.redirects[0] ?? ""} />
                {mode === "访问网关" && <p>在网关启用每次请求检查。检查失败时拒绝转发。</p>}
              </>
            ) : (
              <>
                {embedded && (
                  <Notice message="同页登录需要支持 embedded 的 SDK 版本。当前示例对应开发版。" />
                )}
                <CopyValue
                  value={
                    "npm install " +
                    pkg +
                    (front !== "JavaScript" ? " @seeridia/authority" : "") +
                    (back === "FastAPI"
                      ? "\npip install 'seer-authority[fastapi]'"
                      : " @seeridia/authority-server")
                  }
                />
                <h2>服务端</h2>
                <CopyValue value={server} />
                {back !== "FastAPI" && (
                  <p>示例使用本地内存。生产环境请在 createAuth 中传入持久化的 store。</p>
                )}
                <h2>登录组件</h2>
                <CopyValue value={component} />
                <CopyValue
                  value={
                    "import '@seeridia/authority/style.css'\nimport '@seeridia/authority/brand/button.css'"
                  }
                />
              </>
            ))}
          {step === 4 && app && (
            <>
              <Details
                items={[
                  ["回调地址", app.redirects.join("、") || "待登记"],
                  ["嵌入来源", embedded ? (frame ? "已登记" : "待配置") : "未使用"],
                  ["密钥", item?.delivery === "pending" ? "待交付" : "已配置"],
                  [
                    "访问策略",
                    b?.fallback
                      ? "默认访问"
                      : b?.order.length
                        ? b.order.length + " 条"
                        : (app.group ?? "未设置"),
                  ],
                  ["当前状态", app.enabled ? "已启用" : "未启用"],
                ]}
              />
              <p>这里只检查登记信息。请在应用内完成一次登录、刷新和退出，核对会话记录。</p>
              <Button
                onClick={() => {
                  refresh();
                  check(new Date().toLocaleTimeString());
                }}
              >
                重新检查
              </Button>
              {called && <small>检查于 {called}</small>}
              <a href={"/admin/clients/" + id + "?tab=config"}>管理配置与启用状态</a>
            </>
          )}
          <div className="sa-buttons">
            {step > 0 && (
              <Button variant="outline" onClick={() => go(step - 1)}>
                上一步
              </Button>
            )}
            {step < 4 && (
              <Button disabled={!app} onClick={() => go(step + 1)}>
                继续
              </Button>
            )}
          </div>
        </Panel>
        <div className="sa-stack">
          <Panel title="你的组合">
            <Details
              items={[
                ["应用", app?.name ?? "未选择"],
                ["前端", front],
                ["服务端", back],
                ["登录方式", mode],
              ]}
            />
            {app && <a href={"/admin/clients/" + id + "?tab=access"}>管理谁能访问</a>}
          </Panel>
          <Panel title="登录组件预览">
            <Tabs items={["品牌色", "浅色", "深色"]} value={theme} onChange={tone} />
            <div className="sa-example" data-theme={theme} data-size={view}>
              <Brand size="mark" />
              使用 SEER 登录
            </div>
            <Tabs items={["标准", "紧凑"]} value={view} onChange={preview} />
            <a download="seer.svg" href="/visuals/flower.svg">
              下载官方 SVG
            </a>
            <CopyValue value="@seeridia/authority/brand/tokens.json" />
          </Panel>
          {embedded && !frame && (
            <Notice message="同页登录需要独立登录域名，并登记与回调地址相同的来源。" />
          )}
        </div>
      </div>
      {show && (
        <ClientEditor
          clients={apps.items}
          groups={groups.data?.items}
          available={available}
          close={() => form(false)}
          registered={(newId) => {
            select(newId);
            go(1);
          }}
        />
      )}
    </>
  );
}
