"use client";

import {
  ArrowUpRight,
  Ban,
  BellRing,
  ChevronRight,
  CircleHelp,
  RefreshCw,
  ShieldAlert,
  UsersRound,
} from "lucide-react";
import { useState } from "react";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource } from "@/components/workspace";
import { EventTable } from "./audit";
import { RowPlaceholders, Tile } from "./common";
import { clock, type Metrics, short } from "./model";
import styles from "./overview.module.css";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

function Trends({ daily }: Pick<Metrics, "daily">) {
  const [values, setValues] = useState(false);
  const [focus, highlight] = useState<number>();
  const counts = daily.map(({ allowed, denied }) => allowed + denied);
  const total = counts.reduce((sum, count) => sum + count, 0);
  const maximum = Math.max(1, ...counts);
  const unit = 10 ** Math.floor(Math.log10(maximum / 4));
  const step = Math.max(1, Math.ceil(maximum / (4 * unit)) * unit);
  const selected = focus ?? counts.length - 1;
  return (
    <section className={`adm-card ${styles.trend}`}>
      <div className="adm-between">
        <h2>登录次数</h2>
        <a className={styles.pill} href="/admin/audit?action=login">
          登录记录
          <ArrowUpRight aria-hidden />
        </a>
      </div>
      <div className="adm-between">
        <div className={styles.total}>
          <strong>{total.toLocaleString("zh-CN")}</strong> 次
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
      <div className={styles.plot}>
        <div aria-hidden className={styles.scale}>
          {[4, 3, 2, 1, 0].map((tick) => (
            <span key={tick}>{tick * step}</span>
          ))}
        </div>
        {daily.map((item, i) => {
          const count = item.allowed + item.denied;
          const start = Date.parse(`${item.day}T00:00:00+08:00`);
          const query = new URLSearchParams({
            action: "login",
            since: new Date(start).toISOString(),
            until: new Date(start + 86_400_000).toISOString(),
          });
          const label = `${item.day}，登录成功 ${item.allowed} 次，失败 ${item.denied} 次`;
          return (
            <a
              href={`/admin/audit?${query}`}
              key={item.day}
              data-active={selected === i || undefined}
              onFocus={() => highlight(i)}
              onBlur={() => highlight(undefined)}
              onPointerEnter={() => highlight(i)}
              onPointerLeave={() => highlight(undefined)}
              title={label}
              aria-label={label}
            >
              <span style={{ height: `${(100 * count) / (step * 4)}%` }}>
                {selected === i && <strong>{count.toLocaleString("zh-CN")}</strong>}
              </span>
              <time dateTime={item.day}>{item.day.slice(5).replace("-", "/")}</time>
            </a>
          );
        })}
      </div>
      {values && (
        <table className="adm-values">
          <caption>最近 7 天登录明细（北京时间）</caption>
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
    </section>
  );
}

function ApplicationStatus({ enabled, inactive }: Pick<Metrics, "enabled" | "inactive">) {
  const count = enabled + inactive;
  const activeShare = count ? (enabled / count) * 100 : 0;
  return (
    <section className={`adm-card ${styles.status}`}>
      <div className="adm-between">
        <h2>应用状态</h2>
        <a href="/admin/clients" aria-label="全部应用">
          <ArrowUpRight aria-hidden />
        </a>
      </div>
      <div className={styles.ring}>
        <svg viewBox="0 0 100 100" aria-hidden>
          <circle
            cx="50"
            cy="50"
            r="44"
            fill="none"
            stroke={count ? "var(--chart-2)" : "var(--muted)"}
            strokeWidth="9"
          />
          {enabled > 0 && (
            <circle
              cx="50"
              cy="50"
              r="44"
              fill="none"
              pathLength="100"
              stroke="var(--chart-1)"
              strokeWidth="9"
              strokeLinecap="round"
              strokeDasharray={`${activeShare} 100`}
              transform="rotate(-90 50 50)"
            />
          )}
        </svg>
        <strong>{count.toLocaleString("zh-CN")}</strong>
        <span>全部应用</span>
      </div>
      <div className={styles.legend}>
        <a href="/admin/clients?status=enabled">已启用 {enabled}</a>
        <a href="/admin/clients?status=disabled">未启用 {inactive}</a>
      </div>
    </section>
  );
}

function Tasks({ data }: { data: Metrics }) {
  const clients = data.failedClients
    .map((client) => client.name ?? short(client.clientId))
    .join("、");
  const tasks = [
    {
      title: "应用通知发送失败",
      count: data.failed,
      icon: BellRing,
      detail: `${clients && clients + " · "}${data.failed} 条待重试`,
      href: "/admin/deliveries?failed=1",
    },
    {
      title: "凭据交付结果待核实",
      count: data.unknown,
      icon: CircleHelp,
      detail: `你发起的交付中有 ${data.unknown} 项待核实`,
      href: "/admin/deliveries?state=unknown",
    },
    {
      title: "管理员双重验证未就绪",
      count: data.missingMfa,
      icon: ShieldAlert,
      detail: `${data.missingMfa} 人需检查验证器设置`,
      href: "/admin/users?role=authority_admin&mfa=disabled",
    },
    {
      title: "查看登录失败记录",
      count: data.failures,
      icon: ShieldAlert,
      detail: `过去 24 小时共 ${data.failures} 次`,
      href: `/admin/audit?action=login&decision=denied&since=${encodeURIComponent(data.since)}`,
    },
  ].filter((task) => task.count > 0);
  return (
    <section className={`adm-card adm-attention ${styles.attention}`}>
      <div className="adm-between">
        <h2>
          待处理 <span>{tasks.length}</span>
        </h2>
        <a href="/admin/deliveries" aria-label="查看操作与通知">
          <ArrowUpRight aria-hidden />
        </a>
      </div>
      <div className="adm-rows">
        {tasks.map(({ title, detail, href, icon }) => (
          <a key={href} className="adm-row" href={href}>
            <Tile icon={icon} />
            <div className="adm-label">
              <strong>{title}</strong>
              <small>{detail}</small>
            </div>
            <ChevronRight aria-hidden />
          </a>
        ))}
        {!tasks.length && <Nothing title="暂无待处理事项" />}
      </div>
    </section>
  );
}

function Dashboard({ data }: { data: Metrics }) {
  const cards = [
    {
      label: "活跃用户",
      count: data.activeUsers,
      icon: UsersRound,
      detail: `共 ${data.active} 个活跃会话`,
      href: "/admin/users?sessions=active",
    },
    {
      label: "拒绝访问",
      count: data.denials,
      icon: Ban,
      detail: `近 7 天涉及 ${data.deniedApps} 个应用`,
      href: `/admin/audit?action=app.access&decision=denied&since=${encodeURIComponent(data.weekStart)}`,
    },
    {
      label: "撤权通知待确认",
      count: data.unconfirmed,
      icon: BellRing,
      detail: `其中 ${data.failed} 条发送失败`,
      href: "/admin/deliveries",
    },
  ];
  return (
    <div className={styles.dashboard}>
      <Trends daily={data.daily} />
      <ApplicationStatus enabled={data.enabled} inactive={data.inactive} />
      <div className={`adm-metrics ${styles.metrics}`}>
        {cards.map(({ label, count, detail, href, icon }) => (
          <a key={label} href={href} className={styles.metric}>
            <div>
              <Tile icon={icon} />
              {label}
              <ArrowUpRight aria-hidden />
            </div>
            <div>
              <strong>{count.toLocaleString("zh-CN")}</strong>
              <small>{detail}</small>
            </div>
          </a>
        ))}
      </div>
      <section className={`adm-card ${styles.recent}`}>
        <div className="adm-between">
          <h2>最近访问</h2>
          <a className="adm-link" href="/admin/audit?action=app.access">
            全部记录
            <ArrowUpRight aria-hidden />
          </a>
        </div>
        {data.latest.length ? (
          <EventTable items={data.latest} recent />
        ) : (
          <Nothing title="还没有应用访问记录" />
        )}
      </section>
      <Tasks data={data} />
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className={styles.dashboard}>
      <div className={`adm-card ${styles.trend}`}>
        <Placeholder />
        <Placeholder className={styles.chartPlaceholder} />
      </div>
      <div className={`adm-card ${styles.status}`}>
        <Placeholder />
        <Placeholder className={styles.ringPlaceholder} />
      </div>
      <div className={styles.metrics}>
        {["活跃用户", "拒绝访问", "通知"].map((label) => (
          <div key={label} className={styles.metric}>
            <Placeholder />
            <Placeholder className="sk-value" />
          </div>
        ))}
      </div>
      <div className={`adm-card ${styles.recent}`}>
        <Placeholder />
        <RowPlaceholders count={3} />
      </div>
      <div className={`adm-card ${styles.attention}`}>
        <Placeholder />
        <RowPlaceholders count={2} />
      </div>
    </div>
  );
}

export function Overview() {
  const { revision, refresh } = useAdmin();
  const metrics = useResource<Metrics>("admin/overview", revision);
  const { data } = metrics;
  return (
    <Screen
      page="overview"
      summary={
        data && (
          <button
            type="button"
            className={styles.updated}
            onClick={refresh}
            disabled={metrics.refreshing}
            aria-label="刷新概览"
          >
            <span>最近 7 天 · {clock(data.updatedAt)} 更新</span>
            <RefreshCw aria-hidden />
          </button>
        )
      }
    >
      <Loading {...metrics} skeleton={<OverviewSkeleton />}>
        {data && <Dashboard data={data} />}
      </Loading>
    </Screen>
  );
}
