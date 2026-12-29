"use client";

import {
  BellRing,
  ChartNoAxesCombined,
  ChevronRight,
  CircleHelp,
  MonitorSmartphone,
  ScrollText,
  ShieldAlert,
} from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource } from "@/components/workspace";
import { EventTable } from "./audit";
import { Heading, RowPlaceholders, Status, TablePlaceholder, Task, Tile } from "./common";
import { clock, type Metrics, short } from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

function Trends({ daily }: { daily: Metrics["daily"] }) {
  const max = Math.max(4, ...daily.flatMap((row) => [row.allowed, row.denied]));
  const magnitude = 10 ** Math.floor(Math.log10(max / 4));
  const step = Math.ceil(max / (4 * magnitude)) * magnitude;
  const scale = 4 * step;
  const [values, setValues] = useState(false);
  const [focus, highlight] = useState<number>();
  const last = daily.at(focus ?? -1);
  const y = (count: number) => 100 - (count / scale) * 100;
  const x = (index: number) => (100 * index) / Math.max(1, daily.length - 1);
  const total = daily.reduce((sum, day) => sum + day.allowed + day.denied, 0);
  const curve = (key: "allowed" | "denied") =>
    daily
      .map((day, i) => {
        const current = y(day[key]);
        const prior = daily[i - 1];
        if (!prior) return `M0,${current}`;
        const previous = y(prior[key]);
        const dx = (x(i) - x(i - 1)) * 0.4;
        return `C${x(i - 1) + dx},${previous} ${x(i) - dx},${current} ${x(i)},${current}`;
      })
      .join(" ");
  return (
    <div className="adm-trend">
      <div className="adm-between">
        <h2>登录次数</h2>
        <a className="adm-link" href="/admin/audit?action=login">
          登录记录
        </a>
      </div>
      <div className="adm-between">
        <div className="adm-count">
          <strong>{total.toLocaleString("zh-CN")}</strong> <small>次</small>
        </div>
        <button
          type="button"
          className="adm-link"
          aria-expanded={values}
          onClick={() => setValues(!values)}
        >
          {values ? "隐藏数值" : "显示数值"}
        </button>
      </div>
      <div className="adm-legend">
        <span>成功 {last?.allowed}</span>
        <span>失败 {last?.denied}</span>
        <time>{last?.day}</time>
      </div>
      <div className="adm-plot">
        {[4, 3, 2, 1, 0].map((tick) => (
          <span key={tick} style={{ top: `${100 - tick * 25}%` }} className="adm-guide">
            <span>{tick * step}</span>
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" focusable="false">
          <title>最近七天登录趋势</title>
          <defs>
            <linearGradient
              id="login-area"
              x1="0"
              y1="0"
              x2="0"
              y2="1"
              gradientUnits="objectBoundingBox"
            >
              <stop stopColor="var(--primary)" stopOpacity=".2" />
              <stop offset="1" stopColor="var(--primary)" stopOpacity=".015" />
            </linearGradient>
          </defs>
          <path d={`${curve("allowed")} L100,100 L0,100 Z`} fill="url(#login-area)" />
          <path
            d={curve("allowed")}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--primary)"
            strokeWidth="2"
          />
          <path
            d={curve("denied")}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--warning)"
            strokeWidth="1.5"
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
              onFocus={() => highlight(i)}
              onBlur={() => highlight(undefined)}
              onPointerEnter={() => highlight(i)}
              onPointerLeave={() => highlight(undefined)}
              title={label}
              aria-label={label}
            >
              <span style={{ top: `${y(item.allowed)}%` }}>
                {focus === i && <strong>{item.allowed}</strong>}
              </span>
              <span style={{ top: `${y(item.denied)}%` }} />
              <time dateTime={item.day}>{item.day.slice(5).replace("-", "/")}</time>
            </a>
          );
        })}
      </div>
      {values && (
        <table className="adm-values">
          <thead>
            <tr>
              <th>日期</th>
              <th>成功</th>
              <th>失败</th>
            </tr>
          </thead>
          <tbody>
            {daily.map((item) => (
              <tr key={item.day}>
                <th scope="row">{item.day}</th>
                <td>{item.allowed}</td>
                <td>{item.denied}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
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
                <small>过去 24 小时共 {data.failures} 次</small>
              </div>
              <ChevronRight />
            </a>
          )}
          {data.missingMfa > 0 && (
            <a href="/admin/users?role=authority_admin&mfa=disabled" className="adm-row">
              <Tile icon={ShieldAlert} tone="warning" />
              <div className="adm-label">
                <strong>管理员双重验证未就绪</strong>
                <small>{data.missingMfa} 人需检查验证器设置</small>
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
                <strong>凭据交付结果待核实</strong>
                <small>你发起的交付中有 {data.unknown} 项待核实</small>
              </div>
              <ChevronRight />
            </a>
          )}
          {data.unconfirmed > 0 && (
            <a href="/admin/audit" className="adm-row">
              <Tile icon={MonitorSmartphone} />
              <div className="adm-label">
                <strong>撤权通知待确认</strong>
                <small>
                  共 {data.unconfirmed} 条，其中 {data.failed} 条发送失败
                </small>
              </div>
              <ChevronRight />
            </a>
          )}
          {!data.unconfirmed &&
            !data.unknown &&
            !data.failed &&
            !data.failures &&
            !data.missingMfa && <Nothing title="暂无待处理事项" />}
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
  const pendingLayout = <OverviewSkeleton />;
  if (!data)
    return (
      <Screen page="overview">
        <Loading {...metrics} skeleton={pendingLayout} />
      </Screen>
    );
  const cards = [
    {
      label: metricLabels[0],
      count: data.enabled,
      detail: data.inactive + " 个未启用",
      href: "/admin/clients?status=enabled",
    },
    {
      label: metricLabels[1],
      count: data.activeUsers,
      detail: data.active + " 个活跃会话",
      href: "/admin/users?sessions=active",
    },
    {
      label: metricLabels[2],
      count: data.denials,
      detail: "近 7 天涉及 " + data.deniedApps + " 个应用",
      href:
        "/admin/audit?action=app.access&decision=denied&since=" +
        encodeURIComponent(data.weekStart),
    },
    {
      label: metricLabels[3],
      count: data.unconfirmed,
      detail: data.failed + " 条发送失败",
      href: "/admin/audit",
    },
  ];
  return (
    <Screen page="overview">
      <Loading {...metrics} skeleton={pendingLayout}>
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
          {cards.map(({ label, detail, count, href }) => (
            <a key={label} href={href} className="adm-card">
              <div className="adm-between">
                <span>{label}</span>
              </div>
              <strong>{count.toLocaleString("zh-CN")}</strong>
              <small>{detail}</small>
            </a>
          ))}
        </div>
        <div className="adm-split adm-overview">
          <section className="adm-card adm-wide">
            <Trends daily={data.daily} />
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
          description="按北京时间统计最近 7 天的登录次数。选择日期可查看当天的登录记录。"
        >
          <Trends daily={data.daily} />
        </Task>
      </Loading>
    </Screen>
  );
}

const metricLabels = ["已启用应用", "活跃用户", "拒绝访问", "撤权通知待确认"] as const;
function OverviewSkeleton() {
  return (
    <>
      <Heading
        title="概览"
        description={
          <>
            最近 7 天　·　
            <Placeholder className="sk-date" />
          </>
        }
      >
        <Placeholder className="sk-action" />
      </Heading>
      <div className="adm-metrics">
        {metricLabels.map((label) => (
          <div key={label} className="adm-card">
            <div className="adm-between">{label}</div>
            <strong>
              <Placeholder className="sk-value" />
            </strong>
            <small>
              <Placeholder />
            </small>
          </div>
        ))}
      </div>
      <div className="adm-split adm-overview">
        <section className="adm-card adm-wide">
          <div className="adm-trend">
            <div className="adm-between">
              <h2>登录次数</h2>
              <Placeholder className="sk-sub" />
            </div>
            <div className="adm-count">
              <strong>
                <Placeholder className="sk-value" />
              </strong>
            </div>
            <div className="adm-legend">
              <Placeholder />
            </div>
            <div className="adm-plot">
              <Placeholder className="sk-chart" />
            </div>
          </div>
        </section>
        <div className="adm-between adm-narrow">
          <h2>需要关注</h2>
        </div>
        <section className="adm-card adm-attention">
          <div className="adm-wide adm-row">
            <h2>需要处理</h2>
          </div>
          <RowPlaceholders count={5} />
        </section>
      </div>
      <section className="adm-card adm-wide adm-recent-card">
        <h2>最近访问</h2>
        <TablePlaceholder kind="recent" />
      </section>
      <div className="adm-narrow adm-pair">
        <Placeholder className="sk-action" />
        <Placeholder className="sk-action" />
      </div>
    </>
  );
}
