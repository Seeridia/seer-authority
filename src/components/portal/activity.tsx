"use client";

import { Fragment, useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource } from "@/components/workspace";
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
    days: { "30": "近 30 天", "14": "近 14 天", "7": "近 7 天" },
    method: {
      "": "全部操作",
      ...Object.fromEntries(Array.from(methods, ([id, label]) => [id, `${label}登录`])),
    },
    result: { "": "全部结果", allowed: "成功", denied: "未通过" },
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
      className="ac-desktop ac-recent"
      action={
        <a className="ac-link" href="/account/activity">
          查看全部
        </a>
      }
    >
      <Loading {...resource} skeleton={<AccountRows />}>
        {resource.data &&
          (!resource.data.items.length ? (
            <Nothing title="近 30 天暂无账户活动" />
          ) : (
            <div className="ac-rows">
              {resource.data.items.slice(0, 2).map((item) => (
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
export function AccountActivity(props: Connections) {
  const methods = methodNames(props);
  const [category, setCategory] = useState("");
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState(initial);
  const [cursors, setCursors] = useState<string[]>([]);
  const [selected, select] = useState<Activity>();
  const params = new URLSearchParams();
  if (category) params.set("category", category);
  if (query.method) params.set("method", query.method);
  if (query.result) params.set("result", query.result);
  const before = cursors.at(-1);
  if (before) params.set("before", before);
  const resource = useResource<ActivityPage>(`me/activity${params.size ? `?${params}` : ""}`);
  // The API returns the last 30 days newest first. A shorter window ends
  // as soon as a page crosses its cutoff, without fetching older events.
  const cutoff = Date.now() - Number(query.days) * 86_400_000;
  const items = resource.data?.items.filter((item) => Date.parse(item.createdAt) >= cutoff) ?? [];
  const next = items.length === resource.data?.items.length ? resource.data.next : null;
  const count = `近 ${query.days} 天${resource.data ? ` · ${next || before ? "本页" : "共"} ${items.length} 条记录` : ""}`;
  function change(value: Filters) {
    setQuery(value);
    setCursors([]);
    select(undefined);
  }
  const paging = (
    <div className="ac-paging">
      <span className="ac-desktop">{count}</span>
      {before && (
        <Button variant="outline" size="sm" onClick={() => setCursors(cursors.slice(0, -1))}>
          上一页
        </Button>
      )}
      <span aria-live="polite">第 {cursors.length + 1} 页</span>
      {next && (
        <Button variant="outline" size="sm" onClick={() => setCursors([...cursors, next])}>
          下一页
        </Button>
      )}
    </div>
  );
  return (
    <>
      <h1>账户活动</h1>
      <div className="ac-toolbar">
        <div className="ac-tabs">
          {Object.entries(categories).map(([key, label]) => (
            <button
              type="button"
              aria-pressed={key === category}
              key={key}
              onClick={() => {
                setCategory(key);
                change(initial);
              }}
            >
              {label}
            </button>
          ))}
        </div>
        <button type="button" className="ac-link" onClick={() => setOpen(true)}>
          筛选
        </button>
      </div>
      {open && (
        <Task title="筛选账户活动" close={() => setOpen(false)}>
          <FilterOptions
            methods={methods}
            value={query}
            change={(value) => {
              if (value.method) setCategory("login");
              change(value);
            }}
          />
          <Button
            variant="outline"
            onClick={() => {
              change(initial);
              setCategory("");
            }}
          >
            重置
          </Button>
          <Button onClick={() => setOpen(false)}>查看结果</Button>
        </Task>
      )}
      <Panel title={`最近 ${query.days} 天`} className="ac-activity">
        <Loading {...resource} skeleton={<ActivityPlaceholders />}>
          {resource.data &&
            !resource.error &&
            (!items.length ? (
              <Nothing title="没有匹配的活动，试试调整筛选条件" />
            ) : (
              <div>
                <EventHeader />
                {items.map((item, index) => (
                  <Fragment key={item.id}>
                    {(!index ||
                      shortTime(items[index - 1]?.createdAt ?? item.createdAt).split(" ")[0] !==
                        shortTime(item.createdAt).split(" ")[0]) && (
                      <h3 className="ac-day">{shortTime(item.createdAt).split(" ")[0]}</h3>
                    )}
                    <button type="button" className="ac-event" onClick={() => select(item)}>
                      <strong>{item.title}</strong>
                      <span>{item.device ?? "未记录"}</span>
                      <time dateTime={item.createdAt}>
                        {shortTime(item.createdAt).split(" ").at(-1)}
                      </time>
                      <Result item={item} />
                    </button>
                  </Fragment>
                ))}
              </div>
            ))}
        </Loading>
        {(before || next) && paging}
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
