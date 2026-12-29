"use client";

import { ArrowLeft, ChevronRight, RotateCcw, SlidersHorizontal } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loading, Nothing, Notice, when } from "@/components/workspace";
import {
  Choice,
  Details,
  fields,
  Heading,
  Search,
  Status,
  TablePlaceholder,
  Task,
  tableColumns,
  useList,
} from "./common";
import { Person } from "./directory";
import { clock, day, decisions, type Event, eventNames, reasons, short } from "./model";
import { OperationStatus } from "./operations";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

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
function Decision({ item }: { item: Event }) {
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
    item?.target &&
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
                  "/admin/tests?user=" +
                  encodeURIComponent(item.actor) +
                  "&app=" +
                  encodeURIComponent(item.target) +
                  "&event=" +
                  encodeURIComponent(item.id)
                }
              >
                从访问记录新建测试
              </a>
            )}
            <Details
              items={[
                ["操作结果", <Decision key="decision" item={item} />],
                ["原因", reasons[item.reason] ?? item.reason],
                ...(item.source ? [["请求来源", item.source] as [string, string]] : []),
                ...(item.tokenId ? [["令牌编号", item.tokenId] as [string, string]] : []),
                [
                  "操作人",
                  item.actorName ? `${item.actorName} · ${item.actor}` : (item.actor ?? "系统"),
                ],
                ["对象", item.targetName ? `${item.targetName} · ${item.target}` : item.target],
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
              <a className="pat-link" href={"/admin/tokens/" + item.tokenId}>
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
export function EventTable({ items, recent = false }: { items: Event[]; recent?: boolean }) {
  const [selected, inspect] = useState<Event>();
  if (!items.length) return <Nothing title="没有匹配的事件" hint="可调整时间范围或筛选条件。" />;
  return (
    <>
      <Table
        className={recent ? "adm-table adm-recent" : "adm-table adm-events"}
        aria-label={recent ? "最近事件" : "审计事件"}
      >
        <TableHeader className={recent ? "sr-only" : undefined}>
          <TableRow>
            {tableColumns.events.slice(0, 5).map((label) => (
              <TableHead key={label}>{label}</TableHead>
            ))}
            {!recent && <TableHead>{tableColumns.events[5]}</TableHead>}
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
                    <strong>{eventTitle(item)}</strong>
                    <small className="adm-narrow">
                      {clock(item.at)} · {actor(item)} · {target(item)}
                    </small>
                  </span>
                </button>
              </TableCell>
              <TableCell>{target(item)}</TableCell>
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
export function Audit() {
  const list = useList<Event>(
    "audit",
    ["action", "decision", "target", "actor", "operationId", "requestId", "since", "until"],
    8,
  );
  const result = list.result;
  const [open, setOpen] = useState(false);
  const [issue, setIssue] = useState("");
  const show = () => {
    setIssue("");
    setOpen(true);
  };
  const since = list.value("since"),
    until = list.value("until");
  const period =
    since || until ? `${since ? day(since) : "开始"} – ${until ? day(until) : "至今"}` : "全部时间";
  const current =
    since === timeRange("today").since && !until ? "today" : since || until ? "custom" : "";
  const total = `${current === "today" ? "今天" : period} · ${result.data?.total ?? "…"} 条记录`;
  const results =
    list.value("action") === "login"
      ? { ...decisions, denied: "登录失败", failed: "处理失败" }
      : decisions;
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
      <button type="button" className="adm-link adm-reset" onClick={list.reset}>
        <RotateCcw className="adm-wide" />
        重置
      </button>
    </>
  );
  return (
    <Screen page="audit">
      <Heading title="审计日志" />
      <div className="adm-between adm-narrow adm-meta">
        <span>{total}</span>
        {actions}
      </div>
      <section className="adm-table-box">
        {list.value("requestId") && (
          <button className="adm-link" type="button" onClick={() => list.apply({ requestId: "" })}>
            清除请求 ID 筛选 · {list.value("requestId")}
          </button>
        )}
        <form
          method="post"
          className="adm-toolbar adm-wide adm-audit-toolbar"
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
          />
          {selectFilters}
          <span className="adm-pair adm-end">{actions}</span>
        </form>
        <Loading {...result} skeleton={<TablePlaceholder kind="events" />}>
          {result.data && <EventTable items={result.data.items} />}
        </Loading>
        {list.pager(total)}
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
              defaultValue={list.value("action")}
              items={{ "": "所有操作", ...eventNames }}
            />
            <Choice
              label="操作结果"
              name="decision"
              defaultValue={list.value("decision")}
              items={{ "": "全部结果", ...results }}
            />
            {(
              [
                ["actor", "操作人 ID"],
                ["target", "对象 ID"],
                ["operationId", "操作编号"],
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
                list.reset();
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
