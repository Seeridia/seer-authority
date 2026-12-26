"use client";

import {
  ChevronDown,
  ChevronRight,
  Fingerprint,
  History,
  LayoutGrid,
  LockKeyhole,
  LogOut,
  Mail,
  MonitorSmartphone,
  ShieldAlert,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { Sheet, SheetContent, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loading, Nothing, useResource } from "@/components/workspace";
import {
  Detail,
  fullTime,
  GithubMark,
  PageHeader,
  Panel,
  Row,
  StatusBadge,
  shortTime,
  Task,
  Tile,
  type Tone,
} from "./common";
import type { Activity, ActivityPage } from "./sections";

const methods = { github: "GitHub", passkey: "通行密钥", password: "密码" };
const filters = {
  days: { "30": "近 30 天", "14": "近 14 天", "7": "近 7 天" },
  method: { "": "全部操作", github: "GitHub 登录", passkey: "通行密钥登录", password: "密码登录" },
  result: { "": "全部结果", allowed: "成功", denied: "未通过" },
};
const initial = { days: "30", method: "", result: "" };
type Filters = typeof initial;

function FilterOptions({ value, change }: { value: Filters; change: (next: Filters) => void }) {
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
  const family = item.action.split(".")[0];
  if (item.method === "github" || family === "github") return <GithubMark />;
  if (item.method === "passkey" || family === "passkey") return <Fingerprint />;
  if (item.method === "password" || family === "password") return <LockKeyhole />;
  if (family === "factor") return <ShieldCheck />;
  if (family === "consent") return <LayoutGrid />;
  if (family === "session") return <MonitorSmartphone />;
  if (family === "signout") return <LogOut />;
  if (family === "email") return <Mail />;
  if (family === "profile" || family === "account") return <UserRound />;
  return <History />;
}

function eventTone(item: Activity): Tone {
  if (item.decision === "denied") return "danger";
  if (item.action.startsWith("factor.")) return "success";
  return item.action === "login" ? "neutral" : "info";
}

function Result({ item }: { item: Activity }) {
  if (item.action === "consent.decline") return <StatusBadge tone="neutral">已拒绝</StatusBadge>;
  if (item.decision === "denied") return <StatusBadge tone="danger">未通过</StatusBadge>;
  if (item.action === "consent.allow") return <StatusBadge tone="info">已授权</StatusBadge>;
  return <StatusBadge>成功</StatusBadge>;
}

function EventDetails({ item, close }: { item: Activity; close: () => void }) {
  return (
    <Task title={item.title} description={item.description} close={close}>
      <dl className="ac-properties">
        <div>
          <dt>时间</dt>
          <dd>{fullTime(item.createdAt)}</dd>
        </div>
        {item.method && (
          <div>
            <dt>登录方式</dt>
            <dd>{methods[item.method]}</dd>
          </div>
        )}
        <div>
          <dt>结果</dt>
          <dd>
            <Result item={item} />
          </dd>
        </div>
      </dl>
      <p>如果这不是你的操作，请检查在线设备和登录方式。</p>
      <div className="flex flex-wrap gap-2">
        <Button nativeButton={false} render={<a href="/account/sessions" />} variant="outline">
          检查在线设备
        </Button>
        <Button nativeButton={false} render={<a href="/account/security" />}>
          登录与安全
        </Button>
      </div>
    </Task>
  );
}

export function RecentActivity() {
  const resource = useResource<ActivityPage>("me/activity");
  const [selected, select] = useState<Activity>();
  return (
    <Panel
      title="最近活动"
      className="ac-desktop ac-recent"
      action={
        <a className="ac-link" href="/account/activity">
          全部记录
        </a>
      }
    >
      {!resource.data ? (
        <Loading {...resource} />
      ) : !resource.data.items.length ? (
        <Nothing title="近 30 天暂无账户活动" />
      ) : (
        <div>
          {resource.data.items.slice(0, 3).map((item) => (
            <button
              className="ac-recent-row"
              key={item.id}
              type="button"
              onClick={() => select(item)}
            >
              {eventIcon(item)}
              <Detail title={item.title} detail={item.description} />
              <time dateTime={item.createdAt}>{shortTime(item.createdAt)}</time>
              <ChevronRight className="ac-chevron" aria-hidden="true" />
            </button>
          ))}
        </div>
      )}
      {selected && <EventDetails item={selected} close={() => select(undefined)} />}
    </Panel>
  );
}

export function AccountActivity({
  filters: open,
  setFilters,
}: {
  filters: boolean;
  setFilters: (open: boolean) => void;
}) {
  const [query, setQuery] = useState(initial);
  const [cursors, setCursors] = useState<string[]>([]);
  const [selected, select] = useState<Activity>();
  const params = new URLSearchParams();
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
      <PageHeader
        title="账户活动"
        description="如果有你不认识的操作，请打开记录查看详情，并检查账户的登录方式。"
      />
      <div className="ac-mobile ac-heading ac-filter-summary">
        <span>{count}</span>
        <button className="ac-link" type="button" onClick={() => setFilters(true)}>
          <ChevronDown aria-hidden="true" />
          {query.result === "denied" ? "未通过" : query.result === "allowed" ? "成功" : "全部结果"}
        </button>
      </div>
      <Sheet open={open} onOpenChange={setFilters}>
        <SheetContent className="ac-filter-sheet" side="bottom">
          <SheetHeader>
            <SheetTitle>筛选账户活动</SheetTitle>
          </SheetHeader>
          <FilterOptions value={query} change={change} />
          <div className="flex justify-end gap-3">
            <Button variant="outline" onClick={() => change(initial)}>
              重置
            </Button>
            <Button onClick={() => setFilters(false)}>查看结果</Button>
          </div>
        </SheetContent>
      </Sheet>
      <Panel className="ac-activity">
        <div className="ac-toolbar ac-desktop">
          <FilterOptions value={query} change={change} />
          <a className="ac-link" href="/account/sessions">
            <ShieldAlert aria-hidden="true" />
            发现异常？
          </a>
        </div>
        {!resource.data ? (
          <div className="p-5">
            <Loading {...resource} />
          </div>
        ) : items.length === 0 ? (
          <Nothing title="没有符合条件的活动" hint="可更改时间范围、操作类型或结果后再查看。" />
        ) : (
          <>
            <div className="ac-desktop">
              <Table aria-label="账户活动">
                <TableHeader>
                  <TableRow>
                    <TableHead>时间</TableHead>
                    <TableHead>操作</TableHead>
                    <TableHead>登录方式</TableHead>
                    <TableHead>结果</TableHead>
                    <TableHead>
                      <span className="sr-only">详情</span>
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {items.map((item) => (
                    <TableRow key={item.id}>
                      <TableCell>
                        <time dateTime={item.createdAt}>{shortTime(item.createdAt)}</time>
                      </TableCell>
                      <TableCell>
                        <div className="ac-event">
                          <Tile tone={eventTone(item)}>{eventIcon(item)}</Tile>
                          <Detail title={item.title} detail={item.description} />
                        </div>
                      </TableCell>
                      <TableCell>{item.method ? methods[item.method] : "—"}</TableCell>
                      <TableCell>
                        <Result item={item} />
                      </TableCell>
                      <TableCell>
                        <Button
                          variant="link"
                          size="sm"
                          aria-label={`${item.title}详情`}
                          onClick={() => select(item)}
                        >
                          详情
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            </div>
            <div className="ac-mobile ac-events">
              {items.map((item) => (
                <Row
                  key={item.id}
                  icon={eventIcon(item)}
                  tone={eventTone(item)}
                  title={item.title}
                  detail={<time dateTime={item.createdAt}>{shortTime(item.createdAt)}</time>}
                  trailing={item.decision === "denied" && <Result item={item} />}
                  onClick={() => select(item)}
                />
              ))}
            </div>
          </>
        )}
        {resource.data && (
          <div className={!before && !next ? "ac-desktop" : undefined}>{paging}</div>
        )}
        {resource.error && before && (
          <Button variant="link" onClick={() => setCursors([])}>
            回到第一页
          </Button>
        )}
      </Panel>
      <a className="ac-link ac-mobile ac-centered" href="/account/sessions">
        <MonitorSmartphone aria-hidden="true" />
        检查在线设备
      </a>
      {selected && <EventDetails item={selected} close={() => select(undefined)} />}
    </>
  );
}
