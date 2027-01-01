"use client";

import { ArrowLeft, ChevronRight, RotateCcw, SlidersHorizontal, X } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Placeholder } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loading, Nothing, Notice, useResource, when } from "@/components/workspace";
import activity from "./audit.module.css";
import { Panel, type Snapshot } from "./blocks";
import styles from "./checks.module.css";
import {
  Choice,
  Details,
  fields,
  Search,
  Status,
  TablePlaceholder,
  Task,
  tableColumns,
} from "./common";
import { Person } from "./directory";
import directoryStyles from "./directory.module.css";
import { auditReturn, deniedActivity } from "./directory-model";
import {
  clock,
  day,
  decisions,
  distinctLabel,
  type Event,
  eventNames,
  reasons,
  short,
} from "./model";
import { OperationStatus } from "./operations";
import { useAdmin } from "./proof";
import { Screen } from "./screen";
import { useList } from "./use-list";

const tones = {
  allowed: "success",
  pending: "warning",
  denied: "warning",
  failed: "destructive",
} as const;
function eventTitle(item: Event) {
  if (item.action === "session.revoke" && item.resource === "all") return "强制退出全部设备";
  if (item.action === "admin.session" && item.resource === "console") return "登录管理控制台";
  return eventNames[item.action] ?? item.action;
}
function actor(item: Event) {
  return item.actorName ?? short(item.actor) ?? "系统";
}
function target(item: Event) {
  return (
    item.targetName ??
    item.resourceName ??
    short(item.target) ??
    (item.action.startsWith("admin.") ? "管理控制台" : "—")
  );
}
const accessDecisions = { ...decisions, allowed: "允许", denied: "阻止" };
function decisionLabels(action: string): Record<string, string> {
  if (action === "login") return { ...decisions, denied: "登录失败", failed: "处理失败" };
  return action === "app.access" ? accessDecisions : decisions;
}
function eventReason(item: Event) {
  if (item.action === "app.access") {
    if (item.reason === "applied") return "已通过访问检查";
    if (item.reason === "access_denied") return "访问被拒绝，记录未提供具体原因";
  }
  return reasons[item.reason] ?? item.reason;
}
function Decision({ item }: { item: Event }) {
  if (item.action === "app.access")
    return (
      <Status tone={item.decision === "denied" ? "destructive" : tones[item.decision]}>
        {accessDecisions[item.decision]}
      </Status>
    );
  const login =
    item.action === "login" || (item.action === "admin.session" && item.resource === "console");
  return (
    <Status tone={tones[item.decision]}>
      {login && item.decision === "denied" ? "登录失败" : decisions[item.decision]}
    </Status>
  );
}
export function EventDetail({ item, close }: { item?: Event; close: () => void }) {
  const { admin, message } = useAdmin();
  const [person, open] = useState("");
  const subject =
    item?.action === "app.access"
      ? item.actor
      : item?.target &&
          /^(login|user\.|member\.|role\.|session\.|profile\.|account\.)/.test(item.action)
        ? item.target
        : null;
  return (
    <Task
      open={!!item}
      close={() => {
        open("");
        close();
      }}
      title={person ? "用户详情" : "事件详情"}
      wide={!!person}
      description={item && `${eventTitle(item)} · ${when(item.at)}`}
    >
      {person ? (
        <div className="adm-stack">
          <button className="adm-link" type="button" onClick={() => open("")}>
            <ArrowLeft />
            返回事件
          </button>
          {message && <Notice message={message.text} reference={message.reference} />}
          <Person id={person} />
        </div>
      ) : (
        item && (
          <>
            {item.action === "app.access" && item.actor && item.target && (
              <a
                className="adm-link"
                href={
                  "/admin/tests?" +
                  new URLSearchParams({
                    user: item.actor,
                    app: item.target,
                    event: item.id,
                  })
                }
              >
                从访问记录新建测试
              </a>
            )}
            <Details
              items={[
                ["操作结果", <Decision key="decision" item={item} />],
                ["原因", eventReason(item)],
                ...(item.source ? [["请求来源", item.source] as [string, string]] : []),
                ...(item.tokenId ? [["令牌编号", item.tokenId] as [string, string]] : []),
                [
                  item.action === "app.access" ? "账户" : "操作人",
                  item.actorName ? `${item.actorName} · ${item.actor}` : (item.actor ?? "系统"),
                ],
                [
                  item.action === "app.access" ? "应用" : "对象",
                  item.targetName ? `${item.targetName} · ${item.target}` : item.target,
                ],
                [
                  item.action.startsWith("member.") ? "关联组" : "关联资源",
                  item.resourceName ?? item.resource,
                ],
                ["事件编号", item.id],
                ["请求 ID", item.requestId],
                ["操作编号", item.operationId],
              ]}
            />
            {item.tokenId && item.actor === admin.userId && (
              <a className="pat-link" href={`/admin/tokens/${item.tokenId}`}>
                查看令牌与使用记录
              </a>
            )}
            {item.operationId &&
              (!item.tokenId || item.reason === "delivery_required") &&
              item.actor === admin.userId &&
              item.decision !== "denied" && <OperationStatus id={item.operationId} />}
            {subject ? (
              <Button onClick={() => open(subject)}>查看账户与设备</Button>
            ) : (
              item.actor && (
                <Button variant="outline" onClick={() => open(item.actor ?? "")}>
                  查看操作人
                </Button>
              )
            )}
          </>
        )
      )}
    </Task>
  );
}
export function EventTable({
  items,
  recent = false,
  access = false,
}: {
  items: Event[];
  recent?: boolean;
  access?: boolean;
}) {
  const [selected, inspect] = useState<Event>();
  const columns = access
    ? ["时间", "账户", "应用", "记录原因", "结果", "事件编号"]
    : tableColumns.events;
  if (!items.length) return <Nothing title="暂无事件" />;
  return (
    <>
      <Table
        className={recent ? "adm-table adm-recent" : "adm-table adm-events"}
        aria-label={recent ? "最近事件" : access ? "访问记录" : "审计事件"}
      >
        <TableHeader className={recent ? "sr-only" : undefined}>
          <TableRow>
            {columns.slice(0, 5).map((label) => (
              <TableHead key={label}>{label}</TableHead>
            ))}
            {!recent && <TableHead>{columns[5]}</TableHead>}
            <TableHead aria-label="详情" />
          </TableRow>
        </TableHeader>
        <TableBody>
          {items.map((item) => (
            <TableRow key={item.id}>
              <TableCell>
                <time dateTime={item.at} className="adm-label">
                  {!recent && <strong>{day(item.at)}</strong>}
                  <small>{clock(item.at, !recent)}</small>
                </time>
              </TableCell>
              <TableCell>{actor(item)}</TableCell>
              <TableCell>
                <button
                  type="button"
                  className="adm-row-link adm-event-link"
                  onClick={() => inspect(item)}
                >
                  <span className="adm-label">
                    <strong>{access ? target(item) : eventTitle(item)}</strong>
                    <small className="adm-narrow">
                      {clock(item.at)} · {actor(item)}
                      {!access && ` · ${target(item)}`}
                    </small>
                  </span>
                </button>
              </TableCell>
              <TableCell>{access ? eventReason(item) : target(item)}</TableCell>
              <TableCell>
                <Decision item={item} />
              </TableCell>
              {!recent && (
                <TableCell>
                  <code title={item.id}>{short(item.id)}</code>
                </TableCell>
              )}
              <TableCell>
                <ChevronRight />
              </TableCell>
            </TableRow>
          ))}
        </TableBody>
      </Table>
      <EventDetail item={selected} close={() => inspect(undefined)} />
    </>
  );
}
const ranges = { "": "全部时间", today: "今天", week: "最近 7 天", month: "最近 30 天" };
function timeRange(range: string) {
  const now = Date.now();
  const offset = 8 * 3600_000;
  const start =
    range === "today"
      ? Math.floor((now + offset) / 86400_000) * 86400_000 - offset
      : now - (range === "week" ? 7 : 30) * 86400_000;
  return { since: range ? new Date(start).toISOString() : "", until: "" };
}
function localTime(value: string) {
  const local = new Date(Date.parse(value) + 8 * 3600_000);
  return Number.isFinite(local.getTime()) ? local.toISOString().slice(0, 16) : "";
}
function Denials({
  data,
  apply,
}: {
  data: Snapshot;
  apply: (filters: Record<string, string>) => void;
}) {
  const { total, since, days, apps } = deniedActivity(data);
  const peak = Math.max(1, ...days.map(([, count]) => count));
  const start = (date: string) => Date.parse(`${date}T00:00:00+08:00`);
  return (
    <div className={activity.charts}>
      <Panel title="拒绝访问" action={<small>最近 7 天 · {total} 次</small>}>
        <div className={activity.days}>
          {days.map(([date, count]) => (
            <button
              key={date}
              type="button"
              disabled={!count}
              aria-label={`${date} 拒绝访问 ${count} 次`}
              onClick={() =>
                apply({
                  decision: "denied",
                  since: new Date(start(date)).toISOString(),
                  until: new Date(start(date) + 86400_000).toISOString(),
                })
              }
            >
              <span>{count}</span>
              <i style={{ height: `${(count / peak) * 54}px` }} />
              <time dateTime={date}>{date.slice(5).replace("-", "/")}</time>
            </button>
          ))}
        </div>
      </Panel>
      <Panel title="各应用拒绝次数" action={<small>最近 7 天</small>}>
        {!total ? (
          <p>最近 7 天没有拒绝记录。</p>
        ) : (
          <div className={activity.ranking}>
            {apps.slice(0, 3).map(([id, count]) => {
              const app = data.apps.find((app) => app.id === id);
              return (
                <button
                  key={id ?? ""}
                  type="button"
                  disabled={!id}
                  onClick={() => id && apply({ target: id, decision: "denied", since })}
                >
                  <span>{app ? distinctLabel(app, data.apps) : short(id) || "应用未知"}</span>
                  <i style={{ width: `${(count / (apps[0]?.[1] || 1)) * 100}%` }} />
                  <span>{count} 次</span>
                </button>
              );
            })}
          </div>
        )}
      </Panel>
    </div>
  );
}

export function Audit() {
  const params = useSearchParams();
  // Keep the entry point independent of filters changed while investigating.
  const [back] = useState(() => auditReturn(params));
  const [separateTab] = useState(() => params.get("from") === "test-tab");
  const { revision } = useAdmin();
  const list = useList<Event>(
    "audit",
    ["action", "decision", "target", "actor", "operationId", "requestId", "since", "until"],
    8,
  );
  const result = list.result;
  const access = list.value("action") === "app.access";
  const appId = list.value("target");
  const userId = list.value("actor");
  const sample = result.data?.items[0];
  const overview = list.current === "action=app.access" && !list.term && !list.value("cursor");
  const directory = useResource<Snapshot>(
    access &&
      result.data &&
      ((overview && sample) || (appId && !sample?.targetName) || (userId && !sample?.actorName))
      ? "admin/policies"
      : null,
    revision,
  );
  const app =
    (sample?.target === appId && sample.targetName) ||
    directory.data?.apps.find((a) => a.id === appId)?.name;
  const person =
    (sample?.actor === userId && sample.actorName) ||
    directory.data?.people.find((p) => p.id === userId)?.name;
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const [eventType, setEventType] = useState("");
  const show = () => {
    setIssue("");
    setEventType(list.value("action"));
    setOpen(true);
  };
  const since = list.value("since"),
    until = list.value("until");
  const period =
    since || until ? `${since ? day(since) : "开始"} – ${until ? day(until) : "至今"}` : "全部时间";
  const current =
    since === timeRange("today").since && !until ? "today" : since || until ? "custom" : "";
  const total = `${current === "today" ? "今天" : period} · ${result.data?.total ?? "…"} 条记录`;
  const results = decisionLabels(list.value("action"));
  const mobileSummary = [
    !access && eventNames[list.value("action")],
    results[list.value("decision")],
    total,
  ]
    .filter(Boolean)
    .join(" · ");
  const filtered = !!(list.term || list.value("cursor") || (list.current && !overview));
  function reset() {
    if (!access) return list.reset();
    list.apply({
      q: "",
      decision: "",
      actor: "",
      target: "",
      requestId: "",
      operationId: "",
      since: "",
      until: "",
    });
  }
  const clearSearch = () => list.apply({ q: "" });
  const selectFilters = (
    <>
      <Choice
        label="事件类型"
        items={{ "": "所有操作", ...eventNames }}
        name="action"
        value={list.value("action")}
        onChange={(e) => list.apply({ action: e.target.value })}
      />
      <Choice
        label="操作结果"
        items={{ "": "全部结果", ...results }}
        name="decision"
        value={list.value("decision")}
        onChange={(e) => list.apply({ decision: e.target.value })}
      />
      <Choice
        label="时间范围"
        items={{ ...ranges, ...(current === "custom" ? { custom: period } : {}) }}
        value={current}
        onChange={(e) => list.apply(timeRange(e.target.value))}
      />
    </>
  );
  const actions = (
    <>
      <button type="button" className="adm-link adm-end" onClick={show}>
        <SlidersHorizontal />
        筛选条件
      </button>
      {filtered && (
        <button type="button" className="adm-link adm-reset" onClick={reset}>
          <RotateCcw className="adm-wide" />
          重置
        </button>
      )}
    </>
  );
  return (
    <Screen page="audit" title="活动记录">
      {(appId ||
        userId ||
        list.value("operationId") ||
        list.value("requestId") ||
        back ||
        separateTab) && (
        <section className={styles.scope} aria-label="当前筛选与测试">
          {separateTab && <p>请回到原标签页继续测试。</p>}
          {back && (
            <a className="adm-link" href={back.href}>
              <ArrowLeft aria-hidden="true" />
              {back.label}
            </a>
          )}
          {(appId || userId || list.value("operationId") || list.value("requestId")) && (
            <div className={styles.filters}>
              {(
                [
                  ["target", access ? "应用" : "对象", appId, app],
                  ["actor", access ? "账户" : "操作人", userId, person],
                  ["operationId", "操作编号", list.value("operationId"), null],
                  ["requestId", "请求 ID", list.value("requestId"), null],
                ] as const
              ).map(([key, label, id, name]) =>
                id ? (
                  <button
                    key={key}
                    type="button"
                    aria-label={`清除${label}筛选 · ${name || id}`}
                    onClick={() => list.apply({ [key]: "" })}
                  >
                    <span>
                      {label} · {name || id}
                      {name && name !== id && <small>（{short(id)}）</small>}
                    </span>
                    <X aria-hidden="true" />
                  </button>
                ) : null,
              )}
            </div>
          )}
        </section>
      )}
      {overview && sample && (
        <Loading
          {...directory}
          skeleton={
            <div className={activity.charts}>
              <Panel title="拒绝访问">
                <Placeholder className="sk-chart" />
              </Panel>
              <Panel title="各应用拒绝次数">
                <Placeholder className="sk-chart" />
              </Panel>
            </div>
          }
        >
          {directory.data && <Denials data={directory.data} apply={list.apply} />}
        </Loading>
      )}
      <section className={`adm-table-box ${directoryStyles.catalog}`}>
        <form
          method="post"
          className="adm-toolbar adm-audit-toolbar"
          autoComplete="off"
          key={list.term}
          onSubmit={(e) => {
            e.preventDefault();
            list.apply(fields(e.currentTarget));
          }}
        >
          <Search
            id="audit-q"
            label="搜索审计事件"
            submit="搜索"
            placeholder="操作人、对象或请求 ID"
            defaultValue={list.term}
            onChange={(e) => {
              if (list.term && !e.target.value) clearSearch();
            }}
          />
          <div className="adm-wide adm-pair">{selectFilters}</div>
          <span className="adm-pair adm-end">{actions}</span>
        </form>
        {result.data && <small className="adm-narrow">{mobileSummary}</small>}
        <Loading {...result} skeleton={<TablePlaceholder kind="events" />}>
          {result.data &&
            (result.data.items.length ? (
              <EventTable items={result.data.items} access={access} />
            ) : (
              <div className={directoryStyles.empty} role="status">
                <Nothing
                  title={filtered ? "没有匹配的事件" : access ? "暂无访问记录" : "暂无审计事件"}
                />
                {filtered && (
                  <Button variant="outline" onClick={list.term ? clearSearch : reset}>
                    {list.term ? "清空搜索" : access ? "查看全部访问记录" : "查看全部事件"}
                  </Button>
                )}
              </div>
            ))}
        </Loading>
        {!!result.data?.items.length && list.pager(total)}
      </section>
      <Task
        open={open}
        close={() => setOpen(false)}
        title="筛选条件"
        description="可按名称搜索，也可用 ID 或操作编号精确查找。时间按北京时间计算，包含开始时间，不含结束时间。"
      >
        <form
          className="adm-form"
          method="post"
          autoComplete="off"
          onSubmit={(e) => {
            e.preventDefault();
            const data = fields(e.currentTarget);
            const bounds = { since: "", until: "" };
            for (const k of ["since", "until"] as const) {
              const value = data[k];
              if (!value) continue;
              const time = Date.parse(`${value}+08:00`);
              if (!Number.isFinite(time)) {
                setIssue("请输入有效的日期和时间。");
                return;
              }
              bounds[k] =
                value === localTime(list.value(k)) ? list.value(k) : new Date(time).toISOString();
            }
            if (
              bounds.since &&
              bounds.until &&
              Date.parse(bounds.since) >= Date.parse(bounds.until)
            ) {
              setIssue("结束时间必须晚于开始时间。");
              return;
            }
            list.apply({ ...data, ...bounds });
            setOpen(false);
          }}
        >
          <FieldGroup>
            <Search
              label="操作人或对象"
              placeholder="操作人、对象或请求 ID"
              defaultValue={list.term}
            />
            <Choice
              label="事件类型"
              name="action"
              value={eventType}
              onChange={(e) => setEventType(e.target.value)}
              items={{ "": "所有操作", ...eventNames }}
            />
            <Choice
              label="操作结果"
              name="decision"
              defaultValue={list.value("decision")}
              items={{ "": "全部结果", ...decisionLabels(eventType) }}
            />
            {(
              [
                ["actor", eventType === "app.access" ? "账户 ID" : "操作人 ID"],
                ["target", eventType === "app.access" ? "应用 ID" : "对象 ID"],
                ["operationId", "操作编号"],
                ["requestId", "请求 ID"],
              ] as const
            ).map(([key, label]) => (
              <Field key={key}>
                <FieldLabel htmlFor={key}>{label}</FieldLabel>
                <Input
                  id={key}
                  name={key}
                  defaultValue={list.value(key)}
                  pattern="[a-zA-Z0-9_\-]{1,128}"
                />
              </Field>
            ))}
            {(
              [
                ["since", "开始时间"],
                ["until", "结束时间"],
              ] as const
            ).map(([key, label]) => (
              <Field key={key}>
                <FieldLabel htmlFor={key}>{label}</FieldLabel>
                <Input
                  type="datetime-local"
                  name={key}
                  id={key}
                  defaultValue={localTime(list.value(key))}
                  onChange={() => setIssue("")}
                />
              </Field>
            ))}
          </FieldGroup>
          {issue && <p role="alert">{issue}</p>}
          <DialogFooter>
            <Button
              variant="outline"
              type="button"
              onClick={() => {
                reset();
                setOpen(false);
              }}
            >
              重置
            </Button>
            <Button type="submit">应用筛选</Button>
          </DialogFooter>
        </form>
      </Task>
    </Screen>
  );
}
