"use client";

import {
  BellRing,
  CalendarDays,
  ChartNoAxesCombined,
  ChevronRight,
  CircleHelp,
  LayoutGrid,
  MonitorSmartphone,
  ScrollText,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loading, Nothing, useResource } from "@/components/workspace";
import { EventTable } from "./audit";
import { Chart } from "./blocks";
import { Heading, Status, Task, Tile } from "./common";
import { clock, type Metrics, short } from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

function Trends({ daily }: { daily: Metrics["daily"] }) {
  const max = Math.max(4, ...daily.flatMap((row) => [row.allowed, row.denied]));
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.ceil(max / (4 * magnitude)) * magnitude;
  const scale = 4 * step;
  const last = daily.at(-1);
  const y = (count: number) => 100 - (count / scale) * 100;
  const x = (index: number) => (100 * index) / Math.max(1, daily.length - 1);
  const points = (key: "allowed" | "denied") =>
    daily.map((row, i) => `${x(i)},${y(row[key])}`).join(" ");
  return (
    <div className="adm-trend">
      <div className="adm-between">
        <h2>登录趋势</h2>
        <small className="adm-note">
          <CalendarDays />
          最近 7 天
        </small>
      </div>
      <div className="adm-legend">
        <span>成功</span>
        <span>失败</span>
      </div>
      <div className="adm-plot">
        {[4, 3, 2, 1, 0].map((tick) => (
          <span key={tick} style={{ top: `${100 - tick * 25}%` }} className="adm-guide">
            <span>{tick * step}</span>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <title>最近七天登录趋势</title>
          <polygon
            points={`0,100 ${points("allowed")} 100,100`}
            fill="var(--brand-wash)"
            opacity=".6"
          />
          <polyline
            points={points("allowed")}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="2.5"
          />
          <polyline
            points={points("denied")}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--warning)"
            strokeWidth="1.8"
          />
        </svg>
        {daily.map((item, i) => {
          const start = Date.parse(`${item.day}T00:00:00+08:00`);
          const query = new URLSearchParams({
            action: "login",
            since: new Date(start).toISOString(),
            until: new Date(start + 86400_000).toISOString(),
          });
          const label = `${item.day}，登录成功 ${item.allowed} 次，失败 ${item.denied} 次`;
          return (
            <a
              href={`/admin/audit?${query}`}
              key={item.day}
              className="adm-day"
              style={{ left: `${x(i)}%` }}
              title={label}
              aria-label={label}
            >
              <span style={{ top: `${y(item.allowed)}%` }}>
                {last === item && <strong>{item.allowed}</strong>}
              </span>
              <span style={{ top: `${y(item.denied)}%` }} />
              <time dateTime={item.day}>{item.day.slice(5).replace("-", "/")}</time>
            </a>
          );
        })}
      </div>
    </div>
  );
}
function Tasks({ data }: { data: Metrics }) {
  const failures = data.failedClients
    .map((client) => client.name ?? short(client.clientId))
    .join("、");
  return (
    <>
      <div className="adm-between adm-narrow">
        <h2>需要关注</h2>
        <a className="adm-link" href="/admin/deliveries">
          操作与通知
        </a>
      </div>
      <section className="adm-card adm-attention">
        <div className="adm-wide adm-row">
          <h2>需要处理</h2>
          <a href="/admin/deliveries">
            <Status>查看全部</Status>
          </a>
        </div>
        <div className="adm-rows">
          {data.failures > 0 && (
            <a
              className="adm-row"
              href={`/admin/audit?action=login&decision=denied&since=${encodeURIComponent(data.since)}`}
            >
              <Tile icon={ShieldAlert} tone="warning" />
              <div className="adm-label">
                <strong>登录失败</strong>
                <small>过去 24 小时内有 {data.failures} 次失败</small>
              </div>
              <ChevronRight />
            </a>
          )}
          {data.missingMfa > 0 && (
            <a href="/admin/users?role=authority_admin&mfa=disabled" className="adm-row">
              <Tile icon={ShieldAlert} tone="warning" />
              <div className="adm-label">
                <strong>管理员未开启双重验证</strong>
                <small>{data.missingMfa} 人需要设置验证器</small>
              </div>
              <ChevronRight />
            </a>
          )}
          {data.failed > 0 && (
            <a href="/admin/deliveries?failed=1" className="adm-row">
              <Tile icon={BellRing} tone="destructive" />
              <div className="adm-label">
                <strong>应用通知发送失败</strong>
                <small>
                  {failures && `${failures} · `}
                  {data.failed} 条待重试
                </small>
              </div>
              <ChevronRight />
            </a>
          )}
          {data.unknown > 0 && (
            <a href="/admin/deliveries?state=unknown" className="adm-row">
              <Tile icon={CircleHelp} />
              <div className="adm-label">
                <strong>需要核实操作结果</strong>
                <small>本人操作 · {data.unknown} 条</small>
              </div>
              <ChevronRight />
            </a>
          )}
          {!data.unknown && !data.failed && !data.failures && !data.missingMfa && (
            <Nothing title="暂无待处理事项" hint="没有待核实操作、失败通知或验证器提醒。" />
          )}
        </div>
      </section>
    </>
  );
}
export function Overview() {
  const { revision, refresh } = useAdmin();
  const metrics = useResource<Metrics>("admin/overview", revision);
  const [trends, show] = useState(false);
  const data = metrics.data;
  if (!data)
    return (
      <Screen page="overview">
        <Loading {...metrics} />
      </Screen>
    );
  const cards = [
    {
      label: "已启用应用",
      count: data.enabled,
      detail: data.inactive + " 个未启用",
      icon: LayoutGrid,
      href: "/admin/clients?status=enabled",
    },
    {
      label: "活跃用户",
      count: data.activeUsers,
      detail: data.active + " 个活跃会话",
      icon: UsersRound,
      href: "/admin/users?sessions=active",
    },
    {
      label: "拒绝访问",
      count: data.denials,
      detail: "涉及 " + data.deniedApps + " 个应用",
      icon: ShieldAlert,
      href:
        "/admin/audit?action=app.access&decision=denied&since=" +
        encodeURIComponent(data.weekStart),
    },
    {
      label: "待确认退出",
      count: data.unconfirmed,
      detail: data.failed + " 条通知发送失败",
      icon: MonitorSmartphone,
      href: "/admin/deliveries",
    },
  ];
  return (
    <Screen page="overview">
      <Heading
        title="概览"
        description={
          <>
            最近 7 天　·　
            <button type="button" onClick={refresh} aria-label="刷新数据">
              数据更新于 {clock(data.updatedAt)}
            </button>
          </>
        }
      >
        <a className="sa-primary" href="/admin/setup">
          添加应用
        </a>
      </Heading>
      <div className="adm-metrics">
        {cards.map(({ label, detail, icon: Icon, count, href }) => (
          <a key={label} href={href} className="adm-card">
            <div className="adm-between">
              <span>{label}</span>
              <Icon />
            </div>
            <strong>{count.toLocaleString("zh-CN")}</strong>
            <small>{detail}</small>
          </a>
        ))}
      </div>
      <div className="adm-split adm-overview">
        <section className="adm-card adm-wide">
          <h2>每日登录次数</h2>
          <Chart values={data.daily.map((v) => ({ day: v.day, count: v.allowed }))} />
        </section>
        <Tasks data={data} />
      </div>
      <section className="adm-card adm-wide adm-recent-card">
        <div className="adm-between">
          <h2>最近访问</h2>
          <a className="adm-link" href="/admin/audit?action=app.access">
            全部记录
          </a>
        </div>
        {data.latest.length ? (
          <EventTable items={data.latest} recent />
        ) : (
          <Nothing title="还没有应用访问记录" />
        )}
      </section>
      <div className="adm-narrow adm-pair">
        <Button variant="outline" onClick={() => show(true)}>
          <ChartNoAxesCombined data-icon="inline-start" />
          登录趋势
        </Button>
        <Button variant="outline" nativeButton={false} render={<a href="/admin/audit" />}>
          <ScrollText data-icon="inline-start" />
          审计日志
        </Button>
      </div>
      <Task
        open={trends}
        close={() => show(false)}
        title="登录趋势"
        description="选择日期查看当天的登录审计记录。"
      >
        <Trends daily={data.daily} />
      </Task>
    </Screen>
  );
}
