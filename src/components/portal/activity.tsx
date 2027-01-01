"use client";

import { useSearchParams } from "next/navigation";
import { Fragment, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource } from "@/components/workspace";
import type { ActivitySummary } from "@/lib/portal";
import { AccountRows, fullTime, Icon, Panel, Row, StatusBadge, shortTime, Task } from "./common";
import type { Activity, ActivityPage, Profile } from "./sections";

type Connections = Pick<Profile, "connections">;
function methodNames({ connections }: Connections) {
  const methods = new Map([
    ["email", "邮箱验证码"],
    ["passkey", "通行密钥"],
    ["password", "密码"],
  ]);
  for (const { id, label } of connections) methods.set(id, label);
  return methods;
}
const periods = { "30": "近 30 天", "14": "近 14 天", "7": "近 7 天" };
const outcomes = { "": "全部结果", allowed: "成功", denied: "未通过" };
const initial = { days: "30", method: "", result: "" };
type Filters = typeof initial;

function FilterOptions({
  value,
  change,
  methods,
}: {
  value: Filters;
  change: (next: Filters) => void;
  methods: Map<string, string>;
}) {
  const filters = {
    days: periods,
    method: {
      "": "全部操作",
      ...Object.fromEntries(Array.from(methods, ([id, label]) => [id, `${label}登录`])),
    },
    result: outcomes,
  };
  return (
    <div className="ac-filter-options">
      {(Object.keys(filters) as (keyof Filters)[]).map((key) => (
        <NativeSelect
          key={key}
          aria-label={{ days: "时间范围", method: "操作类型", result: "操作结果" }[key]}
          value={value[key]}
          onChange={(event) => change({ ...value, [key]: event.target.value })}
        >
          {Object.entries(filters[key]).map(([id, label]) => (
            <NativeSelectOption value={id} key={id}>
              {label}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      ))}
    </div>
  );
}

function eventIcon(item: Activity) {
  const family = item.method ?? item.action.split(".")[0];
  return (
    <Icon
      name={
        family === "github"
          ? "github"
          : family === "passkey"
            ? "fingerprint"
            : family === "password"
              ? "key"
              : family === "email"
                ? "mail"
                : item.method ||
                    family === "external" ||
                    family === "consent" ||
                    family === "application"
                  ? "link"
                  : family === "session"
                    ? "monitor"
                    : "shield"
      }
    />
  );
}

function Result({ item }: { item: Activity }) {
  if (item.action === "application.logout")
    return <StatusBadge tone="neutral">访问已结束</StatusBadge>;
  if (item.action === "signout" || item.action.startsWith("session."))
    return <StatusBadge tone="neutral">已退出</StatusBadge>;
  if (item.action === "consent.decline") return <StatusBadge tone="neutral">已拒绝</StatusBadge>;
  if (item.decision === "denied") return <StatusBadge tone="danger">未通过</StatusBadge>;
  if (item.action === "consent.allow") return <StatusBadge tone="info">已授权</StatusBadge>;
  return <StatusBadge>成功</StatusBadge>;
}

function EventDetails({
  item,
  close,
  methods,
}: {
  item: Activity;
  close: () => void;
  methods: Map<string, string>;
}) {
  return (
    <Task title={item.title} description={item.description} close={close}>
      <dl className="ac-properties">
        <div>
          <dt>时间</dt>
          <dd>{fullTime(item.createdAt)}</dd>
        </div>
        <div>
          <dt>设备</dt>
          <dd>{item.device ?? "未记录"}</dd>
        </div>
        {item.method && (
          <div>
            <dt>登录方式</dt>
            <dd>
              <bdi>{methods.get(item.method) ?? item.method}</bdi>
            </dd>
          </div>
        )}
        <div>
          <dt>结果</dt>
          <dd>
            <Result item={item} />
          </dd>
        </div>
      </dl>
      <p>如果这不是你的操作，请退出陌生设备，并检查登录方式。</p>
      <div className="flex flex-wrap gap-2">
        <Button nativeButton={false} render={<a href="/account/sessions" />} variant="outline">
          检查登录设备
        </Button>
        <Button nativeButton={false} render={<a href="/account/security" />}>
          登录与安全
        </Button>
      </div>
    </Task>
  );
}

export function RecentActivity(props: Connections) {
  const resource = useResource<ActivityPage>("me/activity");
  const [selected, select] = useState<Activity>();
  return (
    <Panel
      title="最近活动"
      className="ac-recent"
      action={
        <a className="ac-link" href="/account/activity">
          查看全部
        </a>
      }
    >
      <Loading {...resource} skeleton={<AccountRows count={4} />}>
        {resource.data &&
          (!resource.data.items.length ? (
            <Nothing title="近 30 天暂无账户活动" />
          ) : (
            <div className="ac-rows">
              {resource.data.items.slice(0, 4).map((item) => (
                <Row
                  key={item.id}
                  icon={eventIcon(item)}
                  title={item.title}
                  tone={
                    item.decision === "denied"
                      ? "danger"
                      : item.action === "login"
                        ? "success"
                        : "info"
                  }
                  detail={`${shortTime(item.createdAt)} · ${item.device ?? item.description}`}
                  onClick={() => select(item)}
                />
              ))}
            </div>
          ))}
      </Loading>
      {selected && (
        <EventDetails
          item={selected}
          close={() => select(undefined)}
          methods={methodNames(props)}
        />
      )}
    </Panel>
  );
}

const categories = { "": "全部", login: "登录", security: "安全设置", applications: "应用授权" };
function EventHeader() {
  return (
    <div className="ac-event ac-desktop">
      <span>活动</span>
      <span>设备</span>
      <span>时间</span>
      <span>结果</span>
    </div>
  );
}
function ActivityPlaceholders() {
  return (
    <div>
      <Placeholder className="ac-distribution-placeholder" />
      <EventHeader />
      <h3 className="ac-day">
        <Placeholder className="sk-sub" />
      </h3>
      {[1, 2, 3, 4].map((key) => (
        <div className="ac-event" key={key}>
          <strong>
            <Placeholder />
          </strong>
          <span>
            <Placeholder />
          </span>
          <time>
            <Placeholder className="sk-sub" />
          </time>
          <Placeholder className="ac-badge sk-tag" />
        </div>
      ))}
    </div>
  );
}
const series = {
  login: "登录",
  applications: "应用访问与授权",
  logout: "退出",
  account: "账户变更",
};

function Distribution({ counts }: { counts: ActivitySummary }) {
  const keys = (Object.keys(series) as (keyof ActivitySummary)[]).filter((key) => counts[key]);
  return (
    <div className="ac-distribution">
      <div aria-hidden="true">
        {keys.map((key) => (
          <span key={key} data-kind={key} style={{ flex: counts[key] }} />
        ))}
      </div>
      <ul aria-label="活动分布">
        {keys.map((key) => (
          <li key={key} data-kind={key}>
            {series[key]} {counts[key]} 次
          </li>
        ))}
      </ul>
    </div>
  );
}

// Only non-identifying filters are shareable. Keep event cursors in their
// history entry and let the server check they still belong to this account.
function readCursors(): string[] {
  return typeof window === "undefined" ? [] : (history.state?.activityCursors ?? []);
}

export function AccountActivity(props: Connections) {
  const methods = methodNames(props);
  const params = useSearchParams();
  function option(key: string, choices: object, fallback = "") {
    const value = params.get(key) ?? "";
    return Object.hasOwn(choices, value) ? value : fallback;
  }
  const method = params.get("method") ?? "";
  const query = {
    days: option("days", periods, initial.days),
    result: option("result", outcomes),
    method: methods.has(method) ? method : "",
  };
  const category = query.method ? "login" : option("category", categories);
  const [draft, edit] = useState<Filters>();
  const [selected, select] = useState<Activity>();
  const [cursors, setCursors] = useState(readCursors);
  useEffect(() => {
    const restore = () => {
      select(undefined);
      edit(undefined);
      setCursors(readCursors());
    };
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const values = new URLSearchParams({ days: query.days });
  if (category) values.set("category", category);
  if (query.method) values.set("method", query.method);
  if (query.result) values.set("result", query.result);
  const before = cursors.at(-1);
  if (before) values.set("before", before);
  const resource = useResource<ActivityPage & { summary: ActivitySummary }>(
    `me/activity?${values}`,
  );
  const data = resource.data;
  const next = data?.next;
  const total = data && Object.values(data.summary).reduce((sum, n) => sum + n, 0);
  const filtered = query.days !== initial.days || !!query.method || !!query.result;
  function apply(next: Filters, tab: string) {
    const search = new URLSearchParams();
    if (tab) search.set("category", tab);
    if (next.days !== initial.days) search.set("days", next.days);
    if (next.method) search.set("method", next.method);
    if (next.result) search.set("result", next.result);
    history.replaceState({}, "", location.pathname + (search.size ? "?" + search : ""));
    setCursors([]);
    edit(undefined);
  }
  function page(trail: string[]) {
    history.pushState({ activityCursors: trail }, "", location.href);
    setCursors(trail);
    document.querySelector<HTMLElement>(".ac-activity h2")?.scrollIntoView({ block: "start" });
  }
  function results(records: Activity[]) {
    if (!records.length)
      return (
        <>
          <Nothing title={filtered || category ? "没有匹配的活动" : "最近 30 天没有活动"} />
          {(filtered || category) && (
            <Button variant="outline" onClick={() => apply(initial, "")}>
              查看全部活动
            </Button>
          )}
        </>
      );
    const rows = records.map((item) => {
      const [day, time] = shortTime(item.createdAt).split(" ");
      return { item, day, time };
    });
    return (
      <div>
        <EventHeader />
        {rows.map(({ item, day, time }, index) => (
          <Fragment key={item.id}>
            {rows[index - 1]?.day !== day && <h3 className="ac-day">{day}</h3>}
            <button type="button" className="ac-event" onClick={() => select(item)}>
              <strong>{item.title}</strong>
              <span>{item.device ?? "未记录"}</span>
              <time dateTime={item.createdAt}>{time}</time>
              <Result item={item} />
            </button>
          </Fragment>
        ))}
      </div>
    );
  }
  return (
    <>
      <div className="ac-toolbar ac-activity-toolbar">
        <div className="ac-tabs">
          {Object.entries(categories).map(([key, label]) => (
            <button
              type="button"
              aria-pressed={key === category}
              key={key}
              onClick={() => apply({ ...query, method: key === "login" ? query.method : "" }, key)}
            >
              {label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="ac-link"
          aria-label={filtered ? "已筛选" : "筛选"}
          aria-haspopup="dialog"
          onClick={() => edit(query)}
        >
          {filtered ? "已筛选" : "筛选"}
        </button>
      </div>
      {draft && (
        <Task title="筛选账户活动" close={() => edit(undefined)}>
          <FilterOptions methods={methods} value={draft} change={edit} />
          <DialogFooter>
            <Button variant="outline" onClick={() => edit(initial)}>
              重置
            </Button>
            <Button onClick={() => apply(draft, draft.method ? "login" : category)}>
              查看结果
            </Button>
          </DialogFooter>
        </Task>
      )}
      <Panel
        title={`最近 ${query.days} 天`}
        action={
          <span role="status" className="ac-activity-count">
            {total !== undefined && `共 ${total} 条`}
          </span>
        }
        className="ac-activity"
      >
        {filtered && (
          <div className="ac-active-filters">
            {query.days !== initial.days && <span>近 {query.days} 天</span>}
            {query.method && <span>{methods.get(query.method)}登录</span>}
            {query.result && <span>{query.result === "allowed" ? "成功" : "未通过"}</span>}
            <button type="button" className="ac-link" onClick={() => apply(initial, category)}>
              清除筛选
            </button>
          </div>
        )}
        {before && resource.error?.status === 400 ? (
          <>
            <p role="status">活动记录已更新，请回到第一页重新查看。</p>
            <Button variant="outline" onClick={() => apply(query, category)}>
              返回第一页
            </Button>
          </>
        ) : (
          <Loading {...resource} skeleton={<ActivityPlaceholders />}>
            {data && (
              <>
                {data.items.length > 0 && <Distribution counts={data.summary} />}
                {results(data.items)}
                {(before || next) && (
                  <div className="ac-paging">
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!before}
                      onClick={() => page(cursors.slice(0, -1))}
                    >
                      上一页
                    </Button>
                    <span aria-live="polite">第 {cursors.length + 1} 页</span>
                    <Button
                      variant="outline"
                      size="sm"
                      disabled={!next}
                      onClick={() => next && page([...cursors, next])}
                    >
                      下一页
                    </Button>
                  </div>
                )}
              </>
            )}
          </Loading>
        )}
        <a className="ac-link" href="/account/sessions">
          检查登录设备
        </a>
      </Panel>
      {selected && (
        <EventDetails item={selected} close={() => select(undefined)} methods={methods} />
      )}
    </>
  );
}
