"use client";

import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Notice, useResource } from "@/components/workspace";
import { effective } from "@/lib/policy";
import { currentSdkVersion } from "@/lib/sdk-version";
import { AppIconEditor } from "./app-icon-editor";
import { CopyValue, frameFor, Panel, type Snapshot, Tabs, Title } from "./blocks";
import { ClientEditor } from "./client-editor";
import { Details, FieldPlaceholders } from "./common";
import type { Apps, Group } from "./model";
import { useAdmin } from "./proof";
import { type Choices, Preview } from "./sdk-preview";

const steps = ["应用信息", "接入方式", "域名与回调", "访问策略", "安装 SDK", "检查接入", "启用"];
export function Setup({
  data,
  policiesRefreshing,
}: {
  data: Snapshot;
  policiesRefreshing: boolean;
}) {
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
  const [currentSdk, setCurrentSdk] = useState(true);
  const sdkVersion = currentSdk ? currentSdkVersion : "0.3.0";
  const [inspect, showPreview] = useState(false);
  const [checked, setChecked] = useState(false);
  const checking = checked && (policiesRefreshing || list.refreshing);
  const [style, setStyle] = useState<Choices>({
    layout: "compact",
    theme: "light",
    locale: "zh-CN",
  });
  const item = list.data?.items.find((x) => x.id === id);
  const pendingLayout = <SetupSkeleton />;
  if (!list.data) return <Loading {...list} skeleton={pendingLayout} />;
  const apps = list.data;
  const embedded = mode === "同页登录";
  const b = app && effective(data.book, app);
  const origin = app?.redirects[0] ? new URL(app.redirects[0]).origin : "";
  const frame = app && frameFor(data, app);
  const frameReady = b?.origins.includes(origin) && !!frame?.origin;
  const ready =
    !!app?.enabled &&
    !!item &&
    !!origin &&
    (!embedded || frameReady) &&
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
  const params = { mode: loginMode, ...(currentSdk ? style : { locale: style.locale }) };
  const props = Object.entries(params)
    .map(([k, v]) => k + '="' + v + '"')
    .join(" ");
  const object = JSON.stringify(params, null, 2);
  const component =
    front === "React"
      ? "import { AuthProvider, SignInCard } from '@seeridia/authority-react'\nexport function Login() {\n  return <AuthProvider><SignInCard " +
        props +
        " /></AuthProvider>\n}"
      : front === "Vue"
        ? "import { createApp, h } from 'vue'\nimport { SeerAuth, SignInCard } from '@seeridia/authority-vue'\ncreateApp({render: () => h(SignInCard, " +
          object +
          ")}).use(SeerAuth).mount('#login')"
        : front === "Svelte"
          ? "<script>\n  import { SignInCard } from '@seeridia/authority-svelte'\n</script>\n<SignInCard " +
            props +
            " />"
          : "import { mountSignIn } from '@seeridia/authority'\nmountSignIn(document.querySelector('#login'), " +
            object +
            ")";
  const title =
    step === 5 && checked
      ? checking
        ? "正在检查接入配置…"
        : ready
          ? "登记信息检查通过"
          : "请核对接入配置和启用状态"
      : (steps[step] ?? "应用信息");
  const sdk = embedded || mode === "托管登录";
  function navigate(i: number) {
    if (inspect && i === 4) setCurrentSdk(true);
    showPreview(false);
    go(i);
  }
  const available = apps.catalog.filter(
    (a) => !apps.items.some((x) => x.application === a.application),
  );
  return (
    <Loading {...list} skeleton={pendingLayout}>
      <>
        <nav className="sa-wizard" aria-label="接入步骤">
          {steps.map((name, i) => (
            <button
              key={name}
              type="button"
              aria-current={step === i}
              disabled={i > 0 && !app}
              onClick={() => navigate(i)}
            >
              <span aria-hidden="true">{i + 1}</span>
              {name}
            </button>
          ))}
        </nav>
        <Title
          title={inspect ? mode : title}
          sub={[app?.name, sdk ? front + " + " + back : mode].filter(Boolean).join("　/　")}
        >
          {sdk && app && (
            <Button variant={inspect ? "outline" : "default"} onClick={() => showPreview(!inspect)}>
              {inspect ? "关闭预览" : "预览登录"}
            </Button>
          )}
        </Title>
        {inspect && sdk ? (
          <Preview
            choices={style}
            change={setStyle}
            name={app?.name ?? ""}
            navigate={navigate}
            embedded={embedded}
          />
        ) : (
          <div className="sa-split">
            <Panel
              title={
                [
                  "应用信息",
                  "前端和服务端",
                  "登记信息",
                  "谁可以访问",
                  sdk ? "安装命令" : "连接信息",
                  "接入检查",
                  "应用状态",
                ][step] ?? ""
              }
            >
              {step === 0 && (
                <>
                  <label>
                    选择应用
                    <select
                      value={id}
                      onChange={(e) => {
                        select(e.target.value);
                        setChecked(false);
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
                  {item && <AppIconEditor key={item.id + ":" + item.version} item={item} />}
                  <h2>接入方式</h2>
                  {["同页登录", "托管登录", "标准 OIDC", "访问网关"].map((x) => (
                    <label key={x}>
                      <input
                        name="flow"
                        type="radio"
                        checked={mode === x}
                        onChange={() => {
                          choose(x);
                          setChecked(false);
                        }}
                      />
                      {x}
                    </label>
                  ))}
                </>
              )}
              {step === 1 && !sdk && (
                <a href="https://authority-docs.seeridia.top/quickstarts/">查看标准协议接入说明</a>
              )}
              {step === 1 && sdk && (
                <>
                  <h2>前端</h2>
                  <Tabs
                    items={["React", "Vue", "Svelte", "JavaScript"]}
                    value={front}
                    onChange={ui}
                  />
                  <h2>服务端</h2>
                  <Tabs
                    items={["Express", "Fastify", "Hono", "FastAPI"]}
                    value={back}
                    onChange={api}
                  />
                  <p>Next.js 和 Nuxt 项目可以使用全栈适配包。</p>
                  <CopyValue value={`npm install @seeridia/authority-next@${currentSdkVersion}`} />
                  <CopyValue value={`npm install @seeridia/authority-nuxt@${currentSdkVersion}`} />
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
                      ...(embedded && frame?.origin ? ["SEER_FRAME_ORIGIN=" + frame.origin] : []),
                    ].join("\n")}
                  />
                  <p>仅在应用服务端填写 SEER_CLIENT_SECRET，切勿将密钥提交到仓库。</p>
                  <a href="/admin/deliveries">查看密钥交付</a>
                  {app.redirects.map((uri) => (
                    <CopyValue value={uri} key={uri} />
                  ))}
                  {embedded && <a href={"/admin/clients/" + id + "?tab=config"}>登记嵌入来源</a>}
                </>
              )}
              {step === 3 && app && b && (
                <>
                  <Details
                    items={[
                      ["默认访问", b.fallback ? "允许" : "拒绝"],
                      ["访问规则", b.order.length + " 条"],
                      ["私网", b.privateNetwork || app.private ? "必须连接" : "不限制"],
                      ["双重验证", b.mfa || app.managed ? "需要" : "按账户设置"],
                    ]}
                  />
                  <a href={"/admin/clients/" + id + "?tab=access"}>管理访问策略</a>
                  <a href={"/admin/tests?app=" + id}>测试访问策略</a>
                </>
              )}
              {step === 6 && app && (
                <>
                  <Details
                    items={[
                      ["应用", app.name],
                      ["状态", app.enabled ? "已启用" : "未启用"],
                      [
                        "密钥",
                        item?.delivery === "pending"
                          ? "待交付"
                          : item
                            ? "请核对服务端配置"
                            : "待确认",
                      ],
                    ]}
                  />
                  <a href={"/admin/clients/" + id + "?tab=config"}>
                    {app.enabled ? "查看接入配置" : "前往接入配置启用应用"}
                  </a>
                </>
              )}
              {step === 4 &&
                (mode === "标准 OIDC" || mode === "访问网关" ? (
                  <>
                    <p>请配置发现文档地址、客户端 ID 和回调地址。回调地址必须与登记值完全一致。</p>
                    <CopyValue value={data.issuer + "/.well-known/openid-configuration"} />
                    <CopyValue value={app?.redirects[0] ?? ""} />
                    {mode === "访问网关" && (
                      <p>网关须检查每个请求。检查失败或无法完成时，拒绝转发。</p>
                    )}
                  </>
                ) : (
                  <>
                    <label>
                      示例版本
                      <select
                        value={currentSdk ? "current" : "previous"}
                        onChange={(event) => setCurrentSdk(event.target.value === "current")}
                      >
                        <option value="previous">npm · 0.3.0</option>
                        <option value="current">npm · {currentSdkVersion}</option>
                      </select>
                    </label>
                    <CopyValue
                      value={`npm install ${pkg}@${sdkVersion}${front !== "JavaScript" ? " @seeridia/authority@" + sdkVersion : ""}${back === "FastAPI" ? "\npip install 'seer-authority[fastapi]==" + sdkVersion + "'" : " @seeridia/authority-server@" + sdkVersion}`}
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
              {step === 5 && app && (
                <>
                  <Details
                    items={[
                      ["回调地址", app.redirects.join("、") || "待登记"],
                      [
                        "嵌入来源",
                        !embedded
                          ? "未使用"
                          : frame && !frame.origin
                            ? "未配置" + frame.label
                            : frameReady
                              ? "已登记"
                              : "待配置",
                      ],
                      ["密钥", item?.delivery === "pending" ? "待交付" : "请核对服务端配置"],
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
                  <p>
                    这里只检查登记信息。启用后，请在应用中依次登录、刷新和退出，再核对会话记录。
                  </p>
                  <Button
                    disabled={checking}
                    onClick={() => {
                      refresh();
                      setChecked(true);
                    }}
                  >
                    {checking ? "正在检查…" : checked ? "重新检查" : "检查配置"}
                  </Button>
                  <span role="status" className="sr-only">
                    {checked ? title : ""}
                  </span>
                  <a href={"/admin/clients/" + id + "?tab=config"}>管理配置与启用状态</a>
                </>
              )}
              <div className="sa-buttons">
                {step > 0 && (
                  <Button variant="outline" onClick={() => go(step - 1)}>
                    上一步
                  </Button>
                )}
                {step < steps.length - 1 && (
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
              {sdk && app && (
                <Button variant="outline" onClick={() => showPreview(true)}>
                  预览登录组件
                </Button>
              )}
              <a href="https://authority-docs.seeridia.top/quickstarts/">接入文档</a>
              {embedded && frame && !frameReady && (
                <Notice
                  message={
                    frame.origin
                      ? "请在「接入配置」中登记回调地址对应的来源。"
                      : `尚未配置${frame.label}。请联系管理员配置后再使用同页登录。`
                  }
                />
              )}
            </div>
          </div>
        )}
        {show && (
          <ClientEditor
            clients={apps.items}
            limits={apps.registrationLimits}
            groups={groups.data?.items}
            available={apps.registrationLimits ? apps.catalog : available}
            close={() => form(false)}
            registered={(newId) => {
              select(newId);
              setChecked(false);
              go(1);
            }}
          />
        )}
      </>
    </Loading>
  );
}

export function SetupSkeleton() {
  const app = useSearchParams().get("app");
  return (
    <>
      <div className="sa-wizard">
        {steps.map((name, i) => (
          <span className="sk-step" key={name}>
            <span>{i + 1}</span>
            {name}
          </span>
        ))}
      </div>
      <Title title={app ? "接入方式" : "应用信息"} sub={<Placeholder />} />
      <div className="sa-split">
        <Panel title={app ? "前端和服务端" : "应用信息"}>
          {!app && (
            <>
              <span>选择应用</span>
              <Placeholder className="sk-field" />
              <Placeholder className="sk-field" />
            </>
          )}
          {app ? (
            <>
              <h2>前端</h2>
              <Placeholder className="sk-field" />
              <h2>服务端</h2>
              <Placeholder className="sk-field" />
              <Placeholder />
              <Placeholder className="sk-field" />
              <Placeholder className="sk-field" />
            </>
          ) : (
            <>
              <h2>接入方式</h2>
              {[1, 2, 3, 4].map((key) => (
                <Placeholder key={key} className="sk-field" />
              ))}
            </>
          )}
          <Placeholder className="sk-action" />
        </Panel>
        <Panel title="你的组合">
          <FieldPlaceholders labels={["应用", "前端", "服务端", "登录方式"]} />
        </Panel>
      </div>
    </>
  );
}
