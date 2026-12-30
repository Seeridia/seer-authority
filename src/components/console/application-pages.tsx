"use client";

import { useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import { AccountLink } from "@/components/account-link";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource, when } from "@/components/workspace";
import { type Application, confirmed, decide, effective, type Subject } from "@/lib/policy";
import { EventTable } from "./audit";
import {
  Chart,
  CopyValue,
  duration,
  frameFor,
  Metrics,
  Panel,
  Picker,
  type Snapshot,
  TableList,
  Tabs,
  Title,
  useSnapshot,
  verdict,
} from "./blocks";
import { Review, Tests } from "./checks";
import { Details, FieldPlaceholders, Status, TablePlaceholder } from "./common";
import { DefaultMethod } from "./default-method";
import type { Apps, Client, Event, Page, Section } from "./model";
import { useAdmin } from "./proof";
import { bind, DecisionOrder, Policies } from "./rules";
import { Screen } from "./screen";
import { Setup, SetupSkeleton } from "./setup";

const tabs = {
  overview: "概览",
  access: "访问控制",
  security: "登录与安全",
  config: "接入配置",
  members: "用户与会话",
  logs: "日志",
};
const url = (a: Application, tab: string) => "/admin/clients/" + a.id + "?tab=" + tab;
const test = (a: Application, id?: string) =>
  "/admin/tests?app=" + a.id + (id ? "&user=" + id : "");
const style = (a: Application, data: Snapshot) =>
  effective(data.book, a).origins.length ? "同页登录" : "托管登录";
function checks(data: Snapshot, a: Application, item: Client) {
  const b = effective(data.book, a);
  const frame = frameFor(data, a);
  const urls = a.redirects.map((x) => new URL(x).origin);
  const wait = data.notices
    .filter((n) => n.clientId === a.id && n.state !== "sent")
    .reduce((s, x) => s + x.count, 0);
  return [
    ["回调地址", urls.length ? "已登记" : "未登记"],
    [
      "嵌入来源",
      !b.origins.length
        ? "未启用"
        : !frame.origin
          ? "未配置" + frame.label
          : b.origins.every((o) => urls.includes(o))
            ? "与回调地址匹配"
            : "与回调地址不匹配",
    ],
    [
      "服务端密钥",
      item.delivery === "ready" ? "已交付" : item.delivery === "pending" ? "待交付" : "外部管理",
    ],
    ["退出通知", wait ? wait + " 条待确认" : "无待处理通知"],
  ] as [string, string][];
}
function Summary({ data, app: a, item }: { data: Snapshot; app: Application; item: Client }) {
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
  const b = effective(data.book, a);
  return (
    <>
      <Metrics
        items={[
          [
            "当前会话",
            sessions.length,
            new Set(sessions.map((s) => s.userId)).size + " 个账户",
            url(a, "members"),
          ],
          [
            "近 7 天登录",
            count("allowed"),
            "昨天 " + count("allowed", days.at(-2)) + " 次",
            url(a, "logs"),
          ],
          ["近 7 天拒绝", count("denied"), "查看访问记录", url(a, "logs")],
        ]}
      />
      <div className="sa-split">
        <Panel title="登录趋势">
          <Chart values={days.map((day) => ({ day, count: count("allowed", day) }))} />
        </Panel>
        <Panel title="接入检查" action={<a href={url(a, "config")}>详情</a>}>
          <Details items={[...checks(data, a, item), ["上次检查", when(data.at)]]} />
        </Panel>
      </div>
      <Panel title="访问路径" action={<a href={url(a, "access")}>配置</a>}>
        <div className="sa-graph">
          {[
            [a.private || b.privateNetwork ? "私网" : "网络", "检查来源", "security"],
            ["双重验证", b.mfa ? "每次登录" : "按账户设置", "security"],
            ["匹配策略", "首条匹配生效", "access"],
            ["进入应用", "配置上限 " + duration(b.minutes), "members"],
          ].map(([name, desc, t]) => (
            <a key={name} href={url(a, t ?? "overview")}>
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
  item,
  children,
}: {
  data: Snapshot;
  app: Application;
  item: Client;
  children: ReactNode;
}) {
  const b = effective(data.book, a);
  const frame = frameFor(data, a);
  const [origins, pick] = useState(b.origins);
  const [review, show] = useState(false);
  const pool = Array.from(new Set([...b.origins, ...a.redirects.map((x) => new URL(x).origin)]));
  if (review)
    return (
      <Review
        data={data}
        book={bind(data.book, { ...b, origins })}
        back={() => show(false)}
        done={() => show(false)}
      />
    );
  return (
    <>
      <div className="sa-split">
        <Panel title="接入配置">
          <div>
            客户端 ID
            <CopyValue value={a.id} />
          </div>
          <div>
            签发方
            <CopyValue value={data.issuer} />
          </div>
          <div>
            {frame.label}
            {frame.origin ? <CopyValue value={frame.origin} /> : <p>尚未配置同页登录入口</p>}
          </div>
          {a.redirects.map((uri) => (
            <div key={uri}>
              回调地址
              <CopyValue value={uri} />
            </div>
          ))}
          <h2>允许嵌入的来源</h2>
          <Picker items={pool.map((id) => ({ id, name: id }))} value={origins} change={pick} />
          <p>发布后，只有选中的来源可嵌入登录页。协议、域名和端口须与回调地址一致。</p>
          <Button
            disabled={
              origins.join() === b.origins.join() ||
              origins.some((o) => !a.redirects.some((x) => new URL(x).origin === o))
            }
            onClick={() => show(true)}
          >
            预览变更
          </Button>
        </Panel>
        <Panel title="接入检查">
          <Details items={checks(data, a, item)} />
          <a href={"/admin/setup?app=" + a.id}>安装 SDK 与检查接入配置</a>
          <a href="/admin/deliveries">查看密钥交付</a>
        </Panel>
      </div>
      {children}
    </>
  );
}
function Sessions({ app, data }: { app: Application; data: Snapshot }) {
  const { confirm } = useAdmin();
  const [query, search] = useState("");
  const list = data.people.filter((p) =>
    (p.name + " " + (p.username ?? "")).toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <Panel
      title="用户与会话"
      action={
        <input
          type="search"
          placeholder="搜索账户"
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
              <a key="name" href={"/admin/users/" + p.id}>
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
                        title: "结束「" + p.name + "」的这次应用会话？",
                        summary:
                          app.name + " · " + when(session.at) + "。其他会话和资料授权不受影响。",
                        path: "clients/" + app.id + "/sessions/" + session.ref,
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
function AppLog({ app }: { app: Application }) {
  const { revision } = useAdmin();
  const list = useResource<Page<Event>>(
    "admin/audit/search",
    revision,
    JSON.stringify({ target: app.id, limit: 25 }),
  );
  return (
    <Panel title="应用日志" action={<a href={"/admin/audit?target=" + app.id}>全部记录</a>}>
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
export function ClientPage({ item, children }: { item: Client; children: ReactNode }) {
  const resource = useSnapshot();
  const data = resource.data;
  const params = useSearchParams();
  const tab = params.get("tab") ?? "overview";
  const app = data?.apps.find((a) => a.id === item.id);
  const pendingLayout = <ClientSkeleton name={item.name ?? undefined} tab={tab} />;
  if (!data || !app) return <Loading {...resource} skeleton={pendingLayout} />;
  return (
    <Loading {...resource} skeleton={pendingLayout}>
      <>
        <Title
          title={app.name}
          sub={app.id + "　/　" + style(app, data) + "　/　" + (app.enabled ? "已启用" : "已停用")}
        >
          <a className="sa-primary" href={test(app)}>
            测试访问
          </a>
        </Title>
        <nav className="sa-tabs">
          {Object.entries(tabs).map(([key, label]) => (
            <a key={key} aria-current={tab === key} href={url(app, key)}>
              {label}
            </a>
          ))}
        </nav>
        {tab === "access" || tab === "security" ? (
          <Policies
            page="clients"
            app={app}
            data={data}
            initial={tab === "access" ? "simple" : "security"}
          />
        ) : tab === "config" ? (
          <Connections item={item} app={app} data={data}>
            {children}
          </Connections>
        ) : tab === "members" ? (
          <Sessions app={app} data={data} />
        ) : tab === "logs" ? (
          <AppLog app={app} />
        ) : (
          <Summary data={data} app={app} item={item} />
        )}
      </>
    </Loading>
  );
}
export function DirectoryList({ apps }: { apps: Apps }) {
  const params = useSearchParams();
  const resource = useSnapshot();
  const [q, search] = useState("");
  const [density, setDensity] = useState("标准");
  const [filter, change] = useState(params.get("status") === "enabled" ? "已启用" : "全部");
  const data = resource.data;
  const list =
    data?.apps.filter(
      (x) =>
        (filter === "全部" || x.enabled === (filter === "已启用")) &&
        (x.name + " " + x.id).toLowerCase().includes(q.trim().toLowerCase()),
    ) ?? [];
  return (
    <Screen page="clients">
      <Title title="应用">
        <a href="/admin/setup" className="sa-primary">
          添加应用
        </a>
      </Title>
      <div className="sa-filters">
        <input
          type="search"
          placeholder="搜索名称或客户端 ID"
          value={q}
          onChange={(e) => search(e.target.value)}
        />
        <Tabs value={filter} items={["全部", "已启用", "未启用"]} onChange={change} />
      </div>
      <Loading {...resource} skeleton={<AppDirectorySkeleton density={density} />}>
        {data && (
          <div className="sa-directory" data-density={density}>
            <Panel
              title="应用目录"
              action={
                <div className="sa-density">
                  <small>{list.length} 个应用</small>
                  <select
                    aria-label="行距"
                    value={density}
                    onChange={(e) => setDensity(e.target.value)}
                  >
                    <option>标准</option>
                    <option>紧凑</option>
                  </select>
                </div>
              }
            >
              <TableList
                heads={appColumns}
                empty="未找到应用。请检查筛选条件，或添加应用。"
                rows={list.map((a) => {
                  const b = effective(data.book, a);
                  const info = apps.items.find((i) => i.id === a.id);
                  const scope = b.order.length
                    ? b.order.length + " 条策略"
                    : b.fallback
                      ? "默认允许"
                      : a.group
                        ? data.groups.find((g) => g.key === a.group)?.name
                        : "未设置";
                  return {
                    id: a.id,
                    cells: [
                      <a key="client" className="adm-app-link" href={"/admin/clients/" + a.id}>
                        <strong>{a.name}</strong>
                        <small>{a.id}</small>
                      </a>,
                      style(a, data),
                      [scope, b.privateNetwork ? "私网" : ""].filter(Boolean).join(" · "),
                      duration(b.minutes),
                      <Status key="state" tone={a.enabled ? "success" : "muted"}>
                        {a.enabled ? "已启用" : info?.delivery === "pending" ? "待交付" : "未启用"}
                      </Status>,
                    ],
                  };
                })}
              />
            </Panel>
          </div>
        )}
      </Loading>
      <a className="adm-link" href="/admin/clients?catalog=1">
        查看登记与交付记录
      </a>
    </Screen>
  );
}
export function Matrix({
  user,
  group,
  remove,
}: {
  user?: Subject;
  group?: string;
  remove?: string;
}) {
  const result = useSnapshot();
  const data = result.data;
  const pendingLayout = <MatrixSkeleton remove={!!remove} />;
  if (!data) return <Loading {...result} skeleton={pendingLayout} />;
  const people = user ? [user] : data.people.filter((u) => u.groups.includes(group ?? ""));
  return (
    <Loading {...result} skeleton={pendingLayout}>
      <Panel title="各应用的访问依据">
        <p>以下结果假设用户已连接私网并完成本次双重验证。</p>
        <TableList
          heads={matrixColumns(!!remove)}
          empty="暂无可供判断的账户或应用。"
          rows={people.flatMap((p) =>
            data.apps.map((a) => {
              const d = decide(data.book, a, p, confirmed);
              const after = remove
                ? decide(
                    data.book,
                    a,
                    { ...p, groups: p.groups.filter((k) => k !== remove) },
                    confirmed,
                  )
                : null;
              return {
                id: a.id + "." + p.id,
                cells: [
                  p.name,
                  <a key="app" href={test(a, p.id)}>
                    {a.name}
                  </a>,
                  verdict[d.verdict],
                  after ? verdict[after.verdict] + " · " + after.reason : d.reason,
                ],
              };
            }),
          )}
        />
      </Panel>
    </Loading>
  );
}
export function AccessPage({ page }: { page: Section }) {
  const resource = useSnapshot();
  const data = resource.data;
  const params = useSearchParams();
  const { admin, logout } = useAdmin();
  return (
    <Screen page={page}>
      <Loading
        {...resource}
        skeleton={<AccessSkeleton page={page} defaults={params.get("view") === "default"} />}
      >
        {data &&
          (page === "tests" ? (
            <Tests data={data} />
          ) : page === "setup" ? (
            <Setup data={data} policiesRefreshing={resource.refreshing} />
          ) : page === "settings" ? (
            <>
              <Title title="设置" />
              <div className="sa-split">
                <Panel title="注册与登录">
                  <Details
                    items={[
                      [
                        "开放注册",
                        data.email || data.github ? "所有人均可创建账户" : "暂无可用的注册方式",
                      ],
                      ["GitHub", data.github ? "已启用" : "未配置"],
                      ["邮箱验证码", data.email ? "已启用" : "未配置"],
                    ]}
                  />
                  <a href="/admin/policies?view=default">管理默认访问</a>
                  <a href="/admin/users">平台管理员</a>
                </Panel>
                <div className="sa-stack">
                  <Panel title="管理登录">
                    <p>请保留至少一名可以恢复账户的管理员。</p>
                    <Details
                      items={[
                        ["当前账户", admin.name],
                        ["网络", "已连接私网"],
                        ["会话到期", when(admin.expiresAt)],
                      ]}
                    />
                    <AccountLink href="/account/security">管理登录方式</AccountLink>
                    <Button variant="outline" onClick={logout}>
                      退出管理端
                    </Button>
                  </Panel>
                  <DefaultMethod />
                </div>
                <Panel title="应用接入">
                  <CopyValue value={data.issuer} />
                  <a href="/admin/setup">添加应用</a>
                  <a href="/admin/policies?view=default">默认访问</a>
                  <a href="/admin/deliveries">操作与通知</a>
                </Panel>
              </div>
            </>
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
const matrixColumns = (remove: boolean) => ["账户", "应用", "访问结果", remove ? "移出后" : "依据"];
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
      rows={Array.from({ length: count }, (_, i) => "row-" + i).map((id) => ({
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
export function MatrixSkeleton({ remove = false }: { remove?: boolean }) {
  return (
    <Panel title="各应用的访问依据">
      <p>以下结果假设用户已连接私网并完成本次双重验证。</p>
      <GridPlaceholder heads={matrixColumns(remove)} />
    </Panel>
  );
}
export function AppDirectorySkeleton({ density = "标准" }: { density?: string }) {
  return (
    <div className="sa-directory" data-density={density}>
      <Panel title="应用目录" action={<Placeholder className="sk-action" />}>
        <GridPlaceholder heads={appColumns} directory />
      </Panel>
    </div>
  );
}
export function ClientSkeleton({ name, tab }: { name?: string; tab: string }) {
  return (
    <>
      <Title title={name ?? "应用详情"} sub={<Placeholder />}>
        <Placeholder className="sk-action" />
      </Title>
      <div className="sa-tabs">
        {Object.entries(tabs).map(([key, text]) => (
          <span className="sk-tab" key={key} aria-current={key === tab}>
            {text}
          </span>
        ))}
      </div>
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
          <Panel title="接入配置">
            {["客户端 ID", "签发方", "同页登录入口", "回调地址"].map((text) => (
              <div key={text}>
                {text}
                <Placeholder className="sk-field" />
              </div>
            ))}
            <h2>允许嵌入的来源</h2>
            <Placeholder />
            <Placeholder className="sk-field" />
          </Panel>
          <Panel title="接入检查">
            <FieldPlaceholders labels={connectionLabels} />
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
            {["当前会话", "近 7 天登录", "近 7 天拒绝"].map((label) => (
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
  if (page === "settings")
    return (
      <>
        <Title title="设置" />
        <div className="sa-split">
          <Panel title="注册与登录">
            <FieldPlaceholders labels={["开放注册", "GitHub", "邮箱验证码"]} />
            <Placeholder className="sk-sub" />
            <Placeholder className="sk-sub" />
          </Panel>
          <div className="sa-stack">
            <Panel title="管理登录">
              <p>请保留至少一名可以恢复账户的管理员。</p>
              <FieldPlaceholders labels={["当前账户", "网络", "会话到期"]} />
              <Placeholder className="sk-sub" />
              <Placeholder className="sk-field" />
            </Panel>
            <Panel title="双重验证">
              <p>
                <Placeholder />
                <br />
                <Placeholder className="sk-sub" />
              </p>
              <Placeholder />
            </Panel>
          </div>
          <Panel title="应用接入">
            <Placeholder className="sk-field" />
            <Placeholder className="sk-sub" />
            <Placeholder className="sk-sub" />
            <Placeholder className="sk-sub" />
          </Panel>
        </div>
      </>
    );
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
            {["用例名称", "预期结果"].map((label) => (
              <div key={label} className="grid gap-2">
                {label}
                <Placeholder className="sk-field" />
              </div>
            ))}
            <Placeholder className="sk-field" />
          </Panel>
        </div>
        <Panel title="上次访问" action={<Placeholder className="sk-tag" />}>
          <Placeholder />
        </Panel>
        <Panel title="回归测试" action={<Placeholder className="sk-action" />}>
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
