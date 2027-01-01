"use client";

import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  Clock3,
  Monitor,
  PanelsTopLeft,
  Plus,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { effective } from "@/lib/policy";
import { AppIconEditor } from "./app-icon-editor";
import { applicationScope, deliveryStatus } from "./application-model";
import { DirectoryBack } from "./application-navigation";
import { frameFor, Panel, type Snapshot, Title } from "./blocks";
import { ClientEditor } from "./client-editor";
import type { ClientDraft } from "./client-form";
import { DeliveryAction, Receipt } from "./client-lifecycle";
import { Details, FieldPlaceholders } from "./common";
import type { Apps, Client } from "./model";
import { useAdmin } from "./proof";
import { Preview } from "./sdk-preview";
import styles from "./setup.module.css";
import { Guide, SetupCode } from "./setup-code";
import { Environments } from "./setup-environments";
import {
  backs,
  compatible,
  copySetupChoices,
  docs,
  fronts,
  hasSdkGuide,
  modes,
  readSetup,
  rememberSetup,
  resumeSetup,
  type SetupChoices,
  type SetupCopy,
  type Stage,
  settingsPath,
  setupChecks,
  setupPath,
  stages,
  stepPath,
  usesSdk,
} from "./setup-model";
import { Readiness } from "./setup-readiness";
import { useSetupHistory } from "./use-setup-history";

const steps = Object.keys(stages) as Stage[];
const nextStep = { method: "配置凭据", connect: "查看访问策略", access: "检查启用条件" } as const;

type Change = (change: Partial<SetupChoices>) => void;

function Methods({ choices, update }: { choices: SetupChoices; update: Change }) {
  return (
    <fieldset className={styles.modes}>
      <legend className="sr-only">用户如何登录？</legend>
      {(Object.keys(modes) as SetupChoices["mode"][]).map((key) => (
        <label key={key}>
          <input
            type="radio"
            name="flow"
            aria-label={modes[key][0]}
            checked={key === choices.mode}
            onChange={() => update({ mode: key })}
          />
          <span>{modes[key][0]}</span>
        </label>
      ))}
    </fieldset>
  );
}

function Frameworks({ choices, update }: { choices: SetupChoices; update: Change }) {
  const { front, back } = choices;
  return (
    <div className={styles.frameworks}>
      <label>
        前端
        <select
          value={front}
          onChange={(event) => {
            const front = event.currentTarget.value as SetupChoices["front"];
            update({ front, back: compatible(front, back) ? back : "express" });
          }}
        >
          {Object.entries(fronts).map(([key, name]) => (
            <option key={key} value={key}>
              {name}
            </option>
          ))}
        </select>
      </label>
      <label>
        服务端
        <select
          value={back}
          onChange={(event) => update({ back: event.currentTarget.value as SetupChoices["back"] })}
        >
          {(Object.keys(backs) as SetupChoices["back"][])
            .filter((key) => compatible(front, key))
            .map((key) => (
              <option key={key} value={key}>
                {backs[key]}
              </option>
            ))}
        </select>
      </label>
    </div>
  );
}

function Mark({ item }: { item: Client }) {
  return (
    <span className={styles.icon}>
      {item.iconPixels ? (
        <AppMark pixels={item.iconPixels} size={24} />
      ) : (
        <PanelsTopLeft aria-hidden />
      )}
    </span>
  );
}

function Steps({
  step,
  item,
  move,
  manage,
}: {
  step: Stage;
  item?: Client;
  move?: (target: Stage) => void;
  manage?: () => void;
}) {
  return (
    <nav className={styles.steps} aria-label="接入步骤">
      <div>
        <strong>应用接入</strong>
        <small>{steps.indexOf(step) + 1} / 4</small>
      </div>
      <div className={styles.stepButtons}>
        {steps.map((key, i) => (
          <button
            type="button"
            key={key}
            aria-current={key === step}
            disabled={!move}
            onClick={() => move?.(key)}
          >
            <span aria-hidden>{i + 1}</span>
            {stages[key]}
          </button>
        ))}
      </div>
      {item && manage && (
        <div className={styles.identity}>
          <strong>
            <Mark item={item} />
            {item.name || item.id}
          </strong>
          <small>{item.environment}</small>
          <button type="button" onClick={manage}>
            管理环境
          </button>
        </div>
      )}
      <DirectoryBack className={styles.directory} />
    </nav>
  );
}

export function Setup({
  data,
  apps,
  refreshing,
}: {
  data: Snapshot;
  apps: Apps;
  refreshing: boolean;
}) {
  const initialQuery = useSearchParams();
  const { admin, refresh, clearMessage } = useAdmin();
  const [registration, setRegistration] = useState<{
    draft?: ClientDraft;
    copy?: SetupCopy;
  } | null>(initialQuery.get("new") === "1" ? {} : null);
  const [receipt, showReceipt] = useState(false);
  const [registered, setRegistered] = useState("");
  const [progressSaved, setProgressSaved] = useState(true);
  const { query, navigate, discardPrompt } = useSetupHistory(
    initialQuery,
    !!registration,
    (params) => {
      if (query.get("app") !== params.get("app")) clearMessage();
      setRegistration(params.get("new") === "1" ? {} : null);
      showReceipt(false);
    },
  );
  const id = query.get("app") ?? "";
  const item = apps.items.find((x) => x.id === id);
  const app = data.apps.find((x) => x.id === id);
  const b = app && effective(data.book, app);
  const choices = readSetup(query, !!b?.origins.length);
  const { front, back, mode, version } = choices;
  const step = app && item ? choices.step : "method";
  const index = steps.indexOf(step);
  const sdk = usesSdk(mode);
  const inspect = sdk && !!app && !!item && query.get("preview") === "1";
  const environments = !!app && !!item && query.get("environments") === "1";
  const activeView = [id, step, inspect, environments].join("/");
  const previousView = useRef(activeView);
  const header = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (item && app)
      setProgressSaved(rememberSetup(admin, id, readSetup(query, !!b?.origins.length)));
  }, [admin, app, item, id, query, b?.origins.length]);
  useEffect(() => {
    if (previousView.current === activeView || !header.current || registration) return;
    previousView.current = activeView;
    header.current.focus({ preventScroll: true });
    header.current.scrollIntoView({ block: "start" });
  }, [activeView, registration]);
  function update(patch: Partial<SetupChoices>) {
    navigate(setupPath(id, { ...choices, ...patch }) + (inspect ? "&preview=1" : ""));
  }
  function chooseApp(clientId: string, copy?: SetupCopy) {
    if (!registration) clearMessage();
    showReceipt(false);
    const saved = resumeSetup(admin, clientId);
    const next = copy
      ? copySetupChoices(choices, saved ?? readSetup(new URLSearchParams()), copy)
      : saved;
    navigate(
      clientId ? setupPath(clientId, next) : "/admin/setup",
      environments ? "push" : "replace",
    );
  }
  const currentStep = setupPath(id, choices) + (inspect ? "&preview=1" : "");
  function manage() {
    navigate(currentStep + "&environments=1", "push");
  }
  function move(target: Stage) {
    if (target === "check") refresh();
    const path = stepPath(id, choices, target);
    if (environments) navigate(path, step === target && !inspect ? "back" : "replace", target);
    else if (inspect ? step === target : steps.indexOf(target) < index)
      navigate(path, "back", target);
    else if (inspect) navigate(path);
    else if (target !== step) navigate(path, "push");
  }
  const frame = app && frameFor(data, app);
  const issues = app && item && setupChecks(data.book, app, item, mode, frame?.origin);
  const config = settingsPath(id, "config", choices);
  const preview = sdk && app && item && (
    <Button
      variant={inspect ? "default" : "ghost"}
      onClick={() => {
        const path = setupPath(id, choices);
        if (inspect) navigate(path, "back", step);
        else navigate(`${path}&preview=1`, "push");
      }}
    >
      {!inspect && <Monitor aria-hidden />}
      {inspect ? "关闭预览" : "预览登录"}
    </Button>
  );
  const waiting = item && issues?.credential && (
    <div className={styles.waiting}>
      <Clock3 aria-hidden />
      <div>
        <strong>
          {item.credentialIssue || item.delivery !== "pending" || item.requiresReadback
            ? deliveryStatus(item).label
            : registered === item.id
              ? "应用已登记，等待凭据交付"
              : item.enabled
                ? "等待交付新凭据"
                : "等待凭据交付"}
        </strong>
        <p>{issues.credential}</p>
      </div>
      <DeliveryAction item={item} config={config} receipt={() => showReceipt(true)} />
    </div>
  );
  const next = app && item && step !== "check" && (
    <div className={styles.actions}>
      {step !== "method" ? (
        <Button variant="ghost" onClick={() => move(steps[index - 1] ?? "method")}>
          上一步
        </Button>
      ) : mode === "embedded" ? (
        preview
      ) : (
        <Button
          variant="ghost"
          nativeButton={false}
          render={<a href={`${config}#client-callbacks`} />}
        >
          配置回调地址
        </Button>
      )}
      <Button onClick={() => move(steps[index + 1] ?? "check")}>
        <ArrowRight aria-hidden />
        {nextStep[step]}
      </Button>
    </div>
  );
  const guide = <Guide choices={choices} managed={app?.managed ?? false} />;
  const summary: [string, React.ReactNode][] = [];
  if (item && step === "check")
    summary.push(["客户端", <code key="id">{item.id}</code>], ["环境", item.environment]);
  summary.push(["登录方式", modes[mode][0]]);
  if (sdk) summary.push(["前端", fronts[front]], ["服务端", backs[back]], ["SDK 版本", version]);
  if (item) summary.push(["凭据", deliveryStatus(item).label]);
  const details = app && item && (
    <div className="sa-stack">
      <Panel
        title={step === "check" ? "当前环境" : "当前配置"}
        action={<a href={config}>管理配置与启用状态</a>}
      >
        <Details items={summary} />
        {!item.managed && (
          <div className={styles.guide}>
            <strong>部署预设 · 只读</strong>
            <p>
              登录要求、授权范围和可选回调地址由部署者管理。可在接入配置中调整显示名称、图标和已允许的回调地址。
            </p>
            <a href={currentStep + "&environments=1"}>查看预设与环境</a>
          </div>
        )}
        {step !== "connect" && <div className={styles.guide}>{guide}</div>}
        <div className={styles.tools}>
          {(!issues?.credential || step === "access") && (
            <DeliveryAction item={item} config={config} receipt={() => showReceipt(true)} />
          )}
          {step !== "check" && (
            <button type="button" disabled={refreshing} onClick={refresh}>
              {refreshing ? "正在刷新…" : "刷新状态"}
            </button>
          )}
        </div>
      </Panel>
      {step === "check" ? (
        <Panel title="接入帮助">
          <a href={`${docs}frameworks/?version=${version}`} target="_blank" rel="noreferrer">
            查看接入能力 <ArrowUpRight aria-hidden />
          </a>
          <a href={`${docs}troubleshooting/#callback`} target="_blank" rel="noreferrer">
            回调地址不一致 <ArrowUpRight aria-hidden />
          </a>
          <button className={styles.help} type="button" onClick={() => move("connect")}>
            检查本地配置
          </button>
          {!app.enabled && <p>启用后还需从应用中完成一次实际登录。</p>}
        </Panel>
      ) : (
        <>
          {mode === "embedded" && issues?.embed && (
            <Panel title="嵌入来源">
              <p>{issues.embed}</p>
              <a href={`${config}#client-embedding`}>核对允许嵌入的来源</a>
            </Panel>
          )}
          {step === "method" && sdk && (
            <Panel title="选择其他框架">
              <p>查看其他前后端组合及支持的版本。</p>
              <a href={`${docs}sdk/?version=${version}`} target="_blank" rel="noreferrer">
                查看全部 SDK <ArrowUpRight aria-hidden />
              </a>
            </Panel>
          )}
          {step === "method" && item.managed && (
            <AppIconEditor item={item} refreshing={refreshing} key={`${item.id}.${item.version}`} />
          )}
        </>
      )}
    </div>
  );
  const clients = new Map(apps.items.map((item) => [item.id, item]));
  return (
    <>
      <div className={styles.shell}>
        <Steps
          step={step}
          item={item}
          move={app && item ? move : undefined}
          manage={!environments && app && item?.application ? manage : undefined}
        />
        <div className={styles.main}>
          {!progressSaved && item && app && (
            <p role="status">浏览器无法保存接入进度。请保留当前网址，以便从这一步继续。</p>
          )}
          <div className={styles.stageTitle} tabIndex={-1} ref={header}>
            <Title
              title={
                environments
                  ? "管理环境"
                  : inspect
                    ? modes[mode][0]
                    : app
                      ? stages[step]
                      : "应用接入"
              }
              sub={
                app && item
                  ? [
                      app.name,
                      item.environment,
                      inspect || step === "check" ? modes[mode][0] : null,
                      (inspect || step === "check") && sdk
                        ? `${fronts[front]} + ${backs[back]}`
                        : null,
                      inspect ? version : app.enabled ? "已启用" : "未启用",
                    ]
                      .filter(Boolean)
                      .join("　/　")
                  : "选择已登记的应用，或登记新应用后继续。"
              }
            >
              {environments ? (
                <Button variant="outline" onClick={() => navigate(currentStep, "back", step)}>
                  返回接入
                </Button>
              ) : inspect || step !== "method" ? (
                preview
              ) : (
                app && item && <Methods choices={choices} update={update} />
              )}
            </Title>
          </div>
          {environments && item ? (
            <Environments
              key={item.id}
              item={item}
              apps={apps}
              choices={choices}
              refreshing={refreshing}
              select={chooseApp}
              register={(draft, copy) => setRegistration({ draft, copy })}
            />
          ) : inspect && app ? (
            <Preview
              choices={choices}
              change={update}
              navigate={move}
              name={app.name}
              config={config}
              origin={
                app.redirects[0] && app.redirects.length === 1
                  ? URL.parse(app.redirects[0])?.host
                  : undefined
              }
            />
          ) : (
            <div className={`sa-split ${styles.split}`}>
              <div className="sa-stack">
                {step === "method" && (
                  <Panel
                    title="选择应用"
                    action={
                      <button
                        className={styles.add}
                        type="button"
                        onClick={() => setRegistration({})}
                      >
                        登记新应用 <Plus aria-hidden />
                      </button>
                    }
                  >
                    <div className={styles.picker}>
                      {item && app ? (
                        <>
                          <Mark item={item} />
                          <div>
                            <strong>{app.name}</strong>
                            <small>
                              {item.id}　·　{item.environment}
                            </small>
                          </div>
                        </>
                      ) : (
                        <span>选择已登记应用</span>
                      )}
                      <ChevronDown aria-hidden />
                      <select
                        aria-label="选择应用"
                        value={app?.id ?? ""}
                        onChange={(e) => chooseApp(e.target.value)}
                      >
                        <option value="">选择已登记应用</option>
                        {data.apps.map((a) => {
                          const client = clients.get(a.id);
                          return (
                            <option key={a.id} value={a.id}>
                              {[a.name, client?.environment, a.id].filter(Boolean).join(" · ")}
                            </option>
                          );
                        })}
                      </select>
                    </div>
                    {id && (!app || !item) && (
                      <p role="status">
                        {refreshing ? "正在读取应用…" : "未找到这款应用，请重新选择。"}
                      </p>
                    )}
                    {!id && !data.apps.length && (
                      <p>还没有应用。点击「登记新应用」填写名称和回调地址。</p>
                    )}
                    {app && item && (
                      <>
                        {waiting}
                        {sdk && <Frameworks choices={choices} update={update} />}
                        <p>
                          {modes[mode][1]}
                          {mode === "embedded" && "登录后需由应用后端确认会话。"}
                        </p>
                        {sdk && !hasSdkGuide(choices) && (
                          <p role="status">当前组合暂无完整示例，可以查看协议参考或更换框架。</p>
                        )}
                        {next}
                      </>
                    )}
                  </Panel>
                )}
                {app && item && step === "connect" && (
                  <>
                    {waiting}
                    <SetupCode
                      choices={choices}
                      app={app}
                      issuer={data.issuer}
                      frame={frame?.origin}
                      origins={b?.origins}
                      version={(version) => update({ version })}
                    />
                    {next}
                  </>
                )}
                {step === "access" && app && b && (
                  <Panel title="谁能访问">
                    <Details
                      items={[
                        ["已发布版本", `v${data.version}`],
                        [
                          "未匹配规则时",
                          b.fallback && !app.managed
                            ? "允许访问"
                            : b.registeredGroup && app.managed && !b.order.length
                              ? "按登记的权限组判断"
                              : "拒绝访问",
                        ],
                        ["访问规则", `${b.order.length} 条`],
                        ["私网", b.privateNetwork || app.private ? "必须连接" : "不限制"],
                        ["双重验证", b.mfa || app.managed ? "需要" : "按账户设置"],
                      ]}
                    />
                    {issues?.access && <p>{issues.access}</p>}
                    {issues?.credential && <p>{issues.credential}</p>}
                    <div className="sa-buttons">
                      <a className="sa-primary" href={settingsPath(app.id, "access", choices)}>
                        管理访问策略
                      </a>
                      <a href={`/admin/tests?app=${app.id}`}>测试已发布策略</a>
                    </div>
                    {next}
                  </Panel>
                )}
                {app && item && issues && b && step === "check" && (
                  <Readiness
                    app={app}
                    item={item}
                    choices={choices}
                    groups={data.groups}
                    scope={applicationScope(data.book, app, data.groups).scope}
                    issues={issues}
                    frame={frame?.origin}
                    origins={b.origins}
                    refreshing={refreshing}
                    check={refresh}
                    receipt={() => showReceipt(true)}
                    previous={() => move("access")}
                  />
                )}
              </div>
              {details ?? (
                <Panel title="接入文档">
                  <p>登记应用后，按接入方式配置凭据和访问策略，再检查是否可以启用。</p>
                  <a href={`${docs}manage/`} target="_blank" rel="noreferrer">
                    查看应用登记指南 <ArrowUpRight aria-hidden />
                  </a>
                </Panel>
              )}
            </div>
          )}
        </div>
      </div>
      {receipt && item && <Receipt item={item} close={() => showReceipt(false)} />}
      {registration && (
        <ClientEditor
          discardPrompt={discardPrompt}
          environmentDraft={registration.draft}
          clients={apps.items}
          limits={apps.registrationLimits}
          groups={data.groups}
          available={apps.catalog}
          close={() => {
            setRegistration(null);
            if (query.has("new")) navigate(app ? setupPath(id, choices) : "/admin/setup");
          }}
          registered={(clientId) => {
            setRegistered(clientId);
            chooseApp(clientId, registration.copy);
          }}
        />
      )}
    </>
  );
}

export function SetupSkeleton() {
  const query = useSearchParams();
  const app = !!query.get("app");
  const step = app ? readSetup(query).step : "method";
  const preview = app && query.get("preview") === "1";
  const environments = app && query.get("environments") === "1";
  return (
    <div className={styles.shell}>
      <Steps step={step} />
      <div className={styles.main}>
        <Title
          title={environments ? "管理环境" : preview ? "预览登录" : app ? stages[step] : "应用接入"}
          sub={<Placeholder />}
        >
          {app && <Placeholder className="sk-action" />}
        </Title>
        <div className={`sa-split ${styles.split}`}>
          <Panel
            title={
              environments
                ? "应用环境"
                : preview
                  ? "登录预览"
                  : {
                      method: "选择应用",
                      connect: "凭据与配置",
                      access: "谁能访问",
                      check: "检查接入",
                    }[step]
            }
          >
            <Placeholder className="sk-field" />
            {app && [1, 2, 3, 4].map((k) => <Placeholder className="sk-field" key={k} />)}
            <Placeholder className="sk-action" />
          </Panel>
          <Panel
            title={
              environments
                ? "添加环境"
                : preview
                  ? "预览设置"
                  : !app
                    ? "接入文档"
                    : step === "check"
                      ? "当前环境"
                      : "当前配置"
            }
          >
            <FieldPlaceholders
              labels={
                app ? ["登录方式", "前端", "服务端", "SDK 版本", "凭据"] : ["登记应用", "访问策略"]
              }
            />
          </Panel>
        </div>
      </div>
    </div>
  );
}
