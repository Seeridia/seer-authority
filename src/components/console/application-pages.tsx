"use client";

import { ArrowLeft, Search, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useLayoutEffect, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource, when } from "@/components/workspace";
import { type Application, confirmed, decide, effective, policyMinutes } from "@/lib/policy";
import { exactCallback } from "@/server/admin/client-input";
import {
  applicationScope,
  type ClientTab,
  type DirectoryFilter,
  deliveryStatus,
  directoryFilter,
  directoryFilters,
  directoryResults,
  clientTabs as tabs,
} from "./application-model";
import { DirectoryBack, directoryPosition, rememberDirectory } from "./application-navigation";
import { ApplicationTrend } from "./application-trend";
import styles from "./applications.module.css";
import { EventTable } from "./audit";
import {
  CopyValue,
  duration,
  frameFor,
  Metrics,
  Panel,
  Picker,
  type Snapshot,
  TableList,
  Title,
  useSnapshot,
} from "./blocks";
import { Review, Tests } from "./checks";
import { Details, FieldPlaceholders, Status, TablePlaceholder, Task } from "./common";
import { LoginConnections } from "./connections";
import { type Apps, type Client, type Event, type Page, type Section, short } from "./model";
import { bind, hasAccessPath } from "./policy-draft";
import { usePolicyInputs } from "./policy-workspace";
import { useAdmin } from "./proof";
import { DecisionOrder, Policies } from "./rules";
import { Screen } from "./screen";
import { Setup, SetupSkeleton } from "./setup";
import {
  readSetup,
  resumeSetup,
  type SetupChoices,
  settingsPath,
  setupPath,
  stages,
} from "./setup-model";
import { useClients } from "./use-clients";
import { useDraftGuard } from "./use-draft-guard";

const url = (a: Application, tab: string) => `/admin/clients/${a.id}?tab=${tab}`;
const test = (a: Application, id?: string) =>
  `/admin/tests?app=${a.id}${id ? `&user=${id}&network=private&proof=verified` : ""}`;
function callbackOrigins(a: Application) {
  return new Set(a.redirects.filter(exactCallback).map((uri) => new URL(uri).origin));
}
function checks(data: Snapshot, a: Application, item: Client) {
  const b = effective(data.book, a);
  const frame = frameFor(data, a);
  const urls = callbackOrigins(a);
  const wait = data.notices
    .filter((n) => n.clientId === a.id && n.state !== "sent")
    .reduce((s, x) => s + x.count, 0);
  return [
    [
      "回调地址",
      !a.redirects.length ? "未登记" : a.redirects.every(exactCallback) ? "已登记" : "需核对",
    ],
    [
      "嵌入来源",
      !b.origins.length
        ? "未配置"
        : !frame.origin
          ? `未配置${frame.label}`
          : b.origins.every((o) => urls.has(o))
            ? "与回调地址匹配"
            : "与回调地址不匹配",
    ],
    ["服务端密钥", deliveryStatus(item).label],
    ["退出通知", wait ? `${wait} 条待确认` : "无待处理通知"],
  ] as [string, string][];
}
function Summary({
  data,
  app: a,
  item,
  setup,
}: {
  data: Snapshot;
  app: Application;
  item: Client;
  setup?: SetupChoices;
}) {
  const link = (tab: string) => (setup ? settingsPath(a.id, tab, setup) : url(a, tab));
  const rows = data.daily.filter((r) => r.clientId === a.id);
  const days = Array.from({ length: 7 }, (_, i) =>
    new Date(new Date(data.at).getTime() + (i - 6) * 86400000 + 28800000)
      .toISOString()
      .slice(0, 10),
  );
  const count = (decision: string, day?: string) =>
    rows
      .filter((x) => x.decision === decision && (day ? x.day === day : days.includes(x.day)))
      .reduce((total, x) => total + x.count, 0);
  const sessions = data.sessions.filter((x) => x.clientId === a.id);
  const only = sessions.length === 1 ? sessions[0] : undefined;
  const account = only && data.people.find((p) => p.id === only.userId);
  const b = effective(data.book, a);
  return (
    <>
      <Metrics
        items={[
          [
            "当前会话",
            sessions.length,
            account && only
              ? `${account.name} · ${new Date(only.at).toLocaleTimeString("zh-CN", { hour: "2-digit", minute: "2-digit" })}`
              : `${new Set(sessions.map((s) => s.userId)).size} 个账户`,
            link("members"),
          ],
          [
            "今日登录",
            count("allowed", days.at(-1)),
            `昨天 ${count("allowed", days.at(-2))} 次`,
            link("logs"),
          ],
          ["近 7 天拒绝", count("denied"), "查看访问记录", link("logs")],
        ]}
      />
      <div className={`sa-split ${styles.overview}`}>
        <ApplicationTrend values={days.map((day) => ({ day, count: count("allowed", day) }))} />
        <Panel title="接入检查" action={<a href={link("config")}>详情</a>}>
          <Details items={[...checks(data, a, item), ["上次检查", when(data.at)]]} />
        </Panel>
      </div>
      <Panel title="访问路径" action={<a href={link("access")}>配置</a>}>
        <div className="sa-graph">
          {[
            [a.private || b.privateNetwork ? "私网" : "网络", "检查来源", "security"],
            ["双重验证", a.managed || b.mfa ? "每次登录" : "按账户设置", "security"],
            [
              "匹配策略",
              !hasAccessPath(data.book, a)
                ? "无人可访问"
                : b.order.length
                  ? "首条匹配生效"
                  : b.registeredGroup
                    ? "按登记的权限组判断"
                    : "默认允许",
              "access",
            ],
            ["进入应用", `最长 ${duration(policyMinutes(a, b))}`, "members"],
          ].map(([name, desc, t]) => (
            <a key={name} href={link(t ?? "overview")}>
              <strong>{name}</strong>
              <small>{desc}</small>
            </a>
          ))}
        </div>
      </Panel>
    </>
  );
}
function Connections({
  data,
  app: a,
  children,
}: {
  data: Snapshot;
  app: Application;
  children: (embedding: ReactNode) => ReactNode;
}) {
  const b = effective(data.book, a);
  const frame = frameFor(data, a);
  const [draft, setDraft] = usePolicyInputs().embedding;
  const origins = draft?.origins ?? b.origins;
  const changed = !!draft && draft.origins.join() !== b.origins.join();
  const conflict = changed && draft.version !== data.version;
  const preview = useRef<HTMLButtonElement>(null);
  const returning = useRef(false);
  const [review, show] = useState(false);
  const [discard, askDiscard] = useState(false);
  useDraftGuard(changed);
  useLayoutEffect(() => {
    if (returning.current) {
      returning.current = false;
      if (preview.current && !preview.current.disabled) preview.current.focus();
      else document.getElementById("client-embedding")?.focus();
      return;
    }
    const hash = location.hash;
    const target = review
      ? document.getElementById("origin-review")
      : hash === "#client-embedding" ||
          hash === "#client-credentials" ||
          hash === "#client-callbacks"
        ? document.getElementById(hash.slice(1))
        : null;
    target?.focus({ preventScroll: true });
    target?.scrollIntoView({ block: "start" });
  }, [review]);
  function back() {
    returning.current = true;
    show(false);
  }
  if (conflict)
    return (
      <Panel title="嵌入来源有未发布的更改">
        <p role="alert">访问策略已更新，请核对最新来源后重新选择。</p>
        <p>已发布 · {b.origins.join("、") || "无"}</p>
        <p>本页草稿 · {origins.join("、") || "无"}</p>
        <Button
          onClick={() => {
            setDraft(undefined);
            show(false);
          }}
        >
          放弃草稿并加载新版
        </Button>
      </Panel>
    );
  const allowed = callbackOrigins(a);
  const pool = Array.from(new Set([...b.origins, ...allowed]));
  const stale = origins.some((o) => !allowed.has(o));
  if (review)
    return (
      <div id="origin-review" tabIndex={-1} className="sa-stack sa-policy-stage">
        <Review
          data={data}
          book={bind(data.book, { ...b, origins })}
          back={back}
          done={() => {
            setDraft(undefined);
            back();
          }}
        />
      </div>
    );
  return children(
    <div id="client-embedding" tabIndex={-1}>
      <Panel title="同页登录">
        <div>
          {frame.label}
          {frame.origin ? (
            <CopyValue label="复制同页登录入口" value={frame.origin} />
          ) : (
            <p>尚未配置同页登录入口。请联系平台管理员。</p>
          )}
        </div>
        <strong>允许嵌入的来源</strong>
        <Picker
          items={pool.map((id) => ({ id, name: id }))}
          value={origins}
          change={(checked) =>
            setDraft(
              checked.join() === b.origins.join()
                ? undefined
                : { origins: checked, version: data.version },
            )
          }
        />
        <p>发布后，只有选中的来源可嵌入登录页。协议、域名和端口须与回调地址一致。</p>
        {stale && <p role="alert">所选来源与当前回调不符。请取消对应勾选，或先更新回调地址。</p>}
        {!pool.length && <a href="#client-callbacks">先登记完整的 HTTPS 回调地址</a>}
        <div className="sa-buttons">
          <Button ref={preview} disabled={!changed || stale} onClick={() => show(true)}>
            预览变更
          </Button>
          {changed && (
            <Button variant="outline" onClick={() => askDiscard(true)}>
              取消更改
            </Button>
          )}
        </div>
        <Task
          open={discard}
          title="放弃嵌入来源更改？"
          description="已发布的来源保持不变。"
          close={() => askDiscard(false)}
        >
          <DialogFooter>
            <Button variant="outline" onClick={() => askDiscard(false)}>
              继续编辑
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDraft(undefined);
                askDiscard(false);
                requestAnimationFrame(() => document.getElementById("client-embedding")?.focus());
              }}
            >
              放弃更改
            </Button>
          </DialogFooter>
        </Task>
      </Panel>
    </div>,
  );
}
function Sessions({ app, data }: { app: Application; data: Snapshot }) {
  const { confirm } = useAdmin();
  const [query, search] = useState("");
  const list = data.people.filter((p) =>
    `${p.name} ${p.username ?? ""}`.toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Panel
      title="用户与会话"
      action={
        <input
          type="search"
          placeholder="搜索账户"
          aria-label="搜索账户"
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      }
    >
      <p>下表假设用户已连接私网并完成本次双重验证。退出只影响选中的应用会话。</p>
      <TableList
        heads={["账户", "访问依据", "会话", "最近登录", "操作"]}
        rows={list.map((p) => {
          const d = decide(data.book, app, p, confirmed);
          const sessions = data.sessions
            .filter((s) => s.clientId === app.id && s.userId === p.id)
            .sort((a, b) => b.at.localeCompare(a.at));
          return {
            id: p.id,
            cells: [
              <a key="name" href={`/admin/users/${p.id}`}>
                {p.name}
              </a>,
              d.reason,
              sessions.length,
              sessions[0] ? when(sessions[0].at) : "—",
              <div key="action" className="sa-buttons">
                <a href={test(app, p.id)}>测试访问</a>
                {sessions.map((session) => (
                  <button
                    key={session.ref}
                    type="button"
                    onClick={() =>
                      confirm({
                        title: `结束「${p.name}」的这次应用会话？`,
                        summary: `${app.name} · ${when(session.at)}。其他会话和资料授权不受影响。`,
                        path: `clients/${app.id}/sessions/${session.ref}`,
                        method: "DELETE",
                        version: p.version,
                        danger: true,
                        success: "已结束这次应用会话。",
                        accept: "结束会话",
                      })
                    }
                  >
                    退出 · {when(session.at)}
                  </button>
                ))}
              </div>,
            ],
          };
        })}
      />
    </Panel>
  );
}
function AppLog({ id }: { id: string }) {
  const { revision } = useAdmin();
  const list = useResource<Page<Event>>(
    "admin/audit/search",
    revision,
    JSON.stringify({ target: id, limit: 25 }),
  );
  return (
    <Panel title="应用日志" action={<a href={`/admin/audit?target=${id}`}>全部记录</a>}>
      <Loading {...list} skeleton={<TablePlaceholder kind="events" />}>
        {list.data &&
          (list.data.items.length ? (
            <EventTable items={list.data.items} />
          ) : (
            <Nothing title="暂无访问记录" />
          ))}
      </Loading>
    </Panel>
  );
}
export function ClientPage({
  id,
  tab,
  item,
  app,
  data,
  children,
}: {
  id: string;
  tab: ClientTab;
  item?: Client;
  app?: Application;
  data?: Snapshot;
  children: (embedding: ReactNode) => ReactNode;
}) {
  const { admin, refresh } = useAdmin();
  const params = useSearchParams();
  const setup = params.get("from") === "setup" ? readSetup(params) : undefined;
  const editing = tab === "access" || tab === "security";
  if (
    (tab !== "logs" && !app) ||
    ((tab === "logs" || tab === "config" || tab === "overview") && !item)
  )
    return (
      <>
        <DirectoryBack />
        <Nothing title="未找到此应用" hint="请刷新登记信息，或返回目录选择其他应用。" />
        <Button className={styles.retry} variant="outline" onClick={refresh}>
          刷新记录
        </Button>
      </>
    );
  const enabled = app?.enabled ?? item?.enabled;
  const method = app && data ? applicationScope(data.book, app, data.groups).method : undefined;
  return (
    <>
      {setup ? (
        <a className={`adm-link sa-back ${styles.back}`} href={setupPath(id, setup)}>
          <ArrowLeft aria-hidden />
          返回接入向导 · {stages[setup.step]}
        </a>
      ) : (
        <DirectoryBack />
      )}
      <Title
        title={app?.name ?? item?.name ?? id}
        sub={[short(id), item?.environment, method, enabled ? "已启用" : "未启用"]
          .filter(Boolean)
          .join("　/　")}
      >
        {!editing &&
          !setup &&
          (enabled ? (
            <a className="sa-primary" href={`/admin/tests?app=${encodeURIComponent(id)}`}>
              检查访问
            </a>
          ) : (
            <a className="sa-primary" href={setupPath(id, resumeSetup(admin, id))}>
              继续接入
            </a>
          ))}
      </Title>
      <nav className={`sa-tabs sa-client-tabs ${styles.tabs}`} aria-label="应用详情">
        {Object.entries(tabs).map(([key, label]) => (
          <a
            key={key}
            aria-current={tab === key}
            href={
              setup
                ? settingsPath(id, key, setup)
                : `/admin/clients/${encodeURIComponent(id)}?tab=${key}`
            }
          >
            {label}
          </a>
        ))}
      </nav>
      {tab === "logs" ? (
        <AppLog id={id} />
      ) : (
        data &&
        app &&
        (tab === "access" || tab === "security" ? (
          <>
            <Policies
              page="clients"
              app={app}
              data={data}
              initial={tab === "access" ? "simple" : "security"}
            />
            {tab === "security" && <LoginConnections clientId={app.id} />}
          </>
        ) : tab === "config" ? (
          <Connections app={app} data={data}>
            {children}
          </Connections>
        ) : tab === "members" ? (
          <Sessions app={app} data={data} />
        ) : (
          item && <Summary data={data} app={app} item={item} setup={setup} />
        ))
      )}
    </>
  );
}

export function DirectoryList({ apps, data }: { apps: Apps; data: Snapshot }) {
  const params = useSearchParams();
  const { admin } = useAdmin();
  const [saved] = useState(() => directoryPosition(admin));
  const [q, search] = useState<string>(() => (typeof saved?.q === "string" ? saved.q : ""));
  const [density, setDensity] = useState(saved?.density === "紧凑" ? "紧凑" : "标准");
  const [filter, change] = useState<DirectoryFilter>(() =>
    directoryFilter(saved?.filter ?? params.get("status")),
  );
  const input = useRef<HTMLInputElement>(null);
  useLayoutEffect(() => {
    if (!saved) return;
    if (typeof saved.id === "string")
      (document.getElementById(saved.id) ?? input.current)?.focus({ preventScroll: true });
    if (Number.isFinite(saved.top)) window.scrollTo(0, saved.top);
  }, [saved]);
  function remember(id: string) {
    rememberDirectory(admin, { q, density, filter, id, top: window.scrollY });
  }
  function clearSearch() {
    search("");
    input.current?.focus();
  }
  const { rows, counts } = directoryResults(data.apps, apps.items, q, filter);
  return (
    <>
      <Title title="应用">
        <a
          id="add-application"
          href="/admin/setup?new=1"
          className="sa-primary"
          onClick={() => remember("add-application")}
        >
          添加应用
        </a>
      </Title>
      <div className={styles.filters}>
        <div className={styles.search}>
          <Search aria-hidden />
          <input
            ref={input}
            type="search"
            placeholder="搜索名称、环境或客户端 ID"
            aria-label="搜索名称、环境或客户端 ID"
            maxLength={128}
            autoComplete="off"
            value={q}
            onChange={(e) => search(e.target.value)}
          />
          {q && (
            <button type="button" aria-label="清空搜索" onClick={clearSearch}>
              <X aria-hidden />
            </button>
          )}
        </div>
        <fieldset className={styles.segments} aria-label="应用状态">
          {(Object.keys(directoryFilters) as DirectoryFilter[]).map((key) => (
            <button
              key={key}
              type="button"
              aria-pressed={filter === key}
              onClick={() => change(key)}
            >
              {directoryFilters[key]} <span>{counts[key]}</span>
            </button>
          ))}
        </fieldset>
      </div>
      <div className={`sa-directory ${styles.directory}`} data-density={density}>
        <Panel
          title="应用目录"
          action={
            <fieldset className={styles.density} aria-label="行距">
              <span className="sr-only" role="status">
                {rows.length} 个应用
              </span>
              {["标准", "紧凑"].map((name) => (
                <button
                  type="button"
                  key={name}
                  aria-pressed={density === name}
                  onClick={() => setDensity(name)}
                >
                  {name}
                </button>
              ))}
            </fieldset>
          }
        >
          {!rows.length && data.apps.length > 0 ? (
            <div className={styles.empty} role="status">
              <p>
                {q.trim()
                  ? "没有符合搜索条件的应用。"
                  : filter === "pending"
                    ? "没有等待交付凭据的应用。"
                    : "此分类下还没有应用。"}
              </p>
              {q.trim() ? (
                <Button variant="outline" onClick={clearSearch}>
                  清除关键词
                </Button>
              ) : (
                <Button variant="outline" onClick={() => change("all")}>
                  查看全部应用
                </Button>
              )}
            </div>
          ) : (
            <TableList
              heads={appColumns}
              empty="还没有应用。点击「添加应用」开始登记。"
              rows={rows.map(({ app: a, client }) => {
                const info = applicationScope(data.book, a, data.groups);
                const waiting = client?.requiresReadback || client?.delivery === "pending";
                return {
                  id: a.id,
                  cells: [
                    <a
                      key="client"
                      className="adm-app-link"
                      id={`application-${a.id}`}
                      onClick={() => remember(`application-${a.id}`)}
                      href={`/admin/clients/${encodeURIComponent(a.id)}`}
                    >
                      <strong>{a.name}</strong>
                      <small>
                        {client?.environment && `${client.environment} · `}
                        <span title={a.id}>{short(a.id)}</span>
                      </small>
                    </a>,
                    info.method,
                    info.scope,
                    duration(info.minutes),
                    <div className={styles.state} key="state">
                      {a.enabled ? (
                        <Status tone="success">已启用</Status>
                      ) : (
                        <span className="sr-only">未启用</span>
                      )}
                      {waiting && client && (
                        <a
                          className={styles.handoff}
                          href={`${url(a, "config")}#client-credentials`}
                          id={`credentials-${a.id}`}
                          onClick={() => remember(`credentials-${a.id}`)}
                        >
                          {deliveryStatus(client).label}
                        </a>
                      )}
                      {!a.enabled && (
                        <a
                          className={styles.resume}
                          href={setupPath(a.id, resumeSetup(admin, a.id))}
                          id={`setup-${a.id}`}
                          onClick={() => remember(`setup-${a.id}`)}
                        >
                          继续接入
                        </a>
                      )}
                    </div>,
                  ],
                };
              })}
            />
          )}
        </Panel>
      </div>
      <a
        className="adm-link sa-back"
        id="client-catalog"
        href="/admin/clients?catalog=1"
        onClick={() => remember("client-catalog")}
      >
        查看登记与交付记录
      </a>
    </>
  );
}
export function AccessPage({ page }: { page: Section }) {
  const resource = useSnapshot();
  const data = resource.data;
  const params = useSearchParams();
  const { revision } = useAdmin();
  const clients = useClients(page === "setup" ? "admin/clients" : null, revision);
  return (
    <Screen page={page}>
      <Loading
        {...(data && page === "setup" ? clients : resource)}
        skeleton={<AccessSkeleton page={page} defaults={params.get("view") === "default"} />}
      >
        {data &&
          (page === "tests" ? (
            <Tests data={data} />
          ) : page === "setup" ? (
            clients.data && (
              <Setup
                data={data}
                apps={clients.data}
                refreshing={resource.refreshing || clients.refreshing}
              />
            )
          ) : (
            <Policies
              data={data}
              page={page}
              initial={params.get("view") === "default" ? "default" : "catalog"}
            />
          ))}
      </Loading>
    </Screen>
  );
}

const appColumns = ["应用", "接入方式", "访问范围", "会话上限", "状态"];
function GridPlaceholder({
  heads,
  directory = false,
  count = 4,
}: {
  heads: string[];
  directory?: boolean;
  count?: number;
}) {
  return (
    <TableList
      heads={heads}
      rows={Array.from({ length: count }, (_, i) => `row-${i}`).map((id) => ({
        id,
        cells: heads.map((label, i) =>
          directory && i === 0 ? (
            <span className="adm-app-link" key={label}>
              <strong>
                <Placeholder />
              </strong>
              <small>
                <Placeholder className="sk-sub" />
              </small>
            </span>
          ) : (
            <Placeholder
              key={label}
              className={directory && i === heads.length - 1 ? "sk-tag" : undefined}
            />
          ),
        ),
      }))}
    />
  );
}
export function AppDirectorySkeleton({ density = "标准" }: { density?: string }) {
  return (
    <div className={`sa-directory ${styles.directory}`} data-density={density}>
      <Panel title="应用目录" action={<Placeholder className="sk-action" />}>
        <GridPlaceholder heads={appColumns} directory />
      </Panel>
    </div>
  );
}
export function ClientSkeleton({ name, tab }: { name?: string; tab: string }) {
  return (
    <>
      <Placeholder className="sk-sub" />
      <Title title={name ?? "应用详情"} sub={<Placeholder />}>
        <Placeholder className="sk-action" />
      </Title>
      <nav className={`sa-tabs sa-client-tabs ${styles.tabs}`} aria-label="应用详情">
        {Object.entries(tabs).map(([key, text]) => (
          <span className="sk-tab" key={key} aria-current={key === tab}>
            {text}
          </span>
        ))}
      </nav>
      {tab === "logs" ? (
        <Panel title="应用日志">
          <TablePlaceholder kind="events" />
        </Panel>
      ) : tab === "members" ? (
        <Panel title="用户与会话" action={<Placeholder className="sk-action" />}>
          <p>
            <Placeholder />
            <Placeholder className="sk-sub" />
          </p>
          <GridPlaceholder count={8} heads={["账户", "访问依据", "会话", "最近登录", "操作"]} />
        </Panel>
      ) : tab === "config" ? (
        <div className="sa-split">
          <Panel title="连接配置">
            <FieldPlaceholders labels={["客户端 ID", "回调地址", "授权范围"]} />
            <h2>同页登录</h2>
            <Placeholder />
            <Placeholder className="sk-field" />
          </Panel>
          <Panel title="客户端凭据">
            <FieldPlaceholders labels={["交付记录", "交付状态"]} />
            <Placeholder />
            <Placeholder />
          </Panel>
        </div>
      ) : tab === "access" ? (
        <>
          <div className="sa-tabs">
            <span className="sk-tab" aria-current="true">
              简单配置
            </span>
            <span className="sk-tab">高级策略</span>
          </div>
          <div className="sa-split">
            <Panel title="谁能访问">
              {[1, 2, 3, 4, 5].map((slot) => (
                <Placeholder className="sk-field" key={slot} />
              ))}
            </Panel>
            <Panel title="当前范围">
              <Placeholder />
              <h2>登录条件</h2>
              <Placeholder className="sk-sub" />
              <Placeholder className="sk-field" />
            </Panel>
          </div>
        </>
      ) : tab === "security" ? (
        <div className="sa-split">
          <Panel title="登录条件">
            <Placeholder className="sk-field" />
            <Placeholder className="sk-field" />
            <div className="grid gap-2">
              会话上限（分钟）
              <Placeholder className="sk-field" />
            </div>
            <small>
              <Placeholder />
              <Placeholder className="sk-sub" />
            </small>
          </Panel>
          <Panel title="撤销访问">
            <p>
              <Placeholder />
              <br />
              <Placeholder className="sk-sub" />
            </p>
            <Placeholder />
          </Panel>
        </div>
      ) : (
        <>
          <div className="sa-metrics">
            {["当前会话", "今日登录", "近 7 天拒绝"].map((label) => (
              <div key={label} className="sk-metric">
                <div>{label}</div>
                <strong>
                  <Placeholder className="sk-value" />
                </strong>
                <small>
                  <Placeholder />
                </small>
              </div>
            ))}
          </div>
          <div className="sa-split">
            <Panel title="登录趋势">
              <div className="sk-plot">
                <Placeholder className="sk-chart" />
              </div>
            </Panel>
            <Panel title="接入检查">
              <FieldPlaceholders labels={[...connectionLabels, "上次检查"]} />
            </Panel>
          </div>
          <Panel title="访问路径">
            <div className="sa-graph">
              {["网络", "双重验证", "匹配策略", "进入应用"].map((text) => (
                <span key={text}>
                  {text}
                  <small>
                    <Placeholder />
                  </small>
                </span>
              ))}
            </div>
          </Panel>
        </>
      )}
    </>
  );
}
const connectionLabels = ["回调地址", "嵌入来源", "服务端密钥", "退出通知"];
function AccessSkeleton({ page, defaults }: { page: Section; defaults: boolean }) {
  if (page === "setup") return <SetupSkeleton />;
  if (page === "tests")
    return (
      <>
        <Title title="策略测试" sub={<Placeholder />} />
        <div className="sa-split">
          <Panel title="测试条件">
            {["应用", "账户", "网络", "本次双重验证"].map((label) => (
              <div className="grid gap-2" key={label}>
                {label}
                <Placeholder className="sk-field" />
              </div>
            ))}
            <div className="sa-buttons">
              <Placeholder className="sk-action" />
              <Placeholder className="sk-action" />
              <Placeholder className="sk-action" />
            </div>
          </Panel>
          <Panel title="模拟结果">
            <Placeholder />
            <Placeholder className="sk-action" />
          </Panel>
        </div>
        <Panel title="回归测试" action={<Placeholder className="sk-tag" />}>
          <Placeholder />
        </Panel>
      </>
    );
  if (page === "sets")
    return (
      <>
        <Title title="条件组" sub="满足组内任一条件，即匹配该条件组。">
          <Placeholder className="sk-action" />
        </Title>
        <Panel title="条件组目录">
          <GridPlaceholder heads={["名称", "条件", "引用策略", "操作"]} />
        </Panel>
      </>
    );
  if (defaults)
    return (
      <>
        <Title title="新账户可以访问哪些应用？" sub="账户已启用，未加入权限组。">
          <Placeholder className="sk-action" />
          <Placeholder className="sk-action" />
        </Title>
        <div className="sa-split">
          <Panel title="应用">
            {[1, 2, 3, 4].map((key) => (
              <div className="sa-line" key={key}>
                <div className="grow">
                  <Placeholder />
                  <small>
                    <Placeholder className="sk-sub" />
                  </small>
                </div>
                <Placeholder className="sk-tag" />
              </div>
            ))}
          </Panel>
          <DecisionOrder />
        </div>
      </>
    );
  return (
    <>
      <Title title="访问策略">
        <Placeholder className="sk-action" />
      </Title>
      <Panel title="新账户如何获得访问权限">
        <div className="sa-graph">
          {["注册成功", "默认访问", "应用", "检查访问条件"].map((label) => (
            <span key={label}>
              {label}
              <small>
                <Placeholder />
              </small>
            </span>
          ))}
        </div>
      </Panel>
      <section className="sa-catalog">
        <h2>策略目录</h2>
        <GridPlaceholder heads={["策略", "范围", "匹配条件", "引用", "结果"]} />
      </section>
    </>
  );
}
