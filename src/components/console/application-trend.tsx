"use client";

import { useId, useState } from "react";
import styles from "./applications.module.css";
import { Panel } from "./blocks";

export function ApplicationTrend({ values }: { values: { day: string; count: number }[] }) {
  const fill = useId();
  const [visible, show] = useState(false);
  const total = values.reduce((sum, row) => sum + row.count, 0);
  const step = Math.max(1, Math.ceil(Math.max(...values.map((v) => v.count)) / 3));
  const width = 100 / (values.length - 1);
  const y = (count: number) => 100 - (count / (step * 3)) * 100;
  const curve = values
    .map(({ count }, i) => {
      const previous = values[i - 1];
      if (!previous) return `M 0 ${y(count)}`;
      const mid = (i - 0.5) * width;
      return `C ${mid} ${y(previous.count)}, ${mid} ${y(count)}, ${i * width} ${y(count)}`;
    })
    .join(" ");
  const weekday = new Intl.DateTimeFormat("zh-CN", { weekday: "short", timeZone: "Asia/Shanghai" });
  return (
    <Panel title="登录趋势" action={<small>最近 7 天</small>}>
      <div className={styles.total}>
        <span>
          <strong>{total}</strong> 次
        </span>
        <button type="button" aria-expanded={visible} onClick={() => show(!visible)}>
          {visible ? "隐藏数值" : "显示数值"}
        </button>
      </div>
      <div className={styles.plot} aria-hidden>
        {[3, 2, 1, 0].map((tick) => (
          <span key={tick} style={{ top: `${100 - (tick / 3) * 100}%` }}>
            {step * tick}
          </span>
        ))}
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" focusable="false">
          <title>最近七天登录趋势</title>
          <defs>
            <linearGradient id={fill} x1="0" y1="0" x2="0" y2="1">
              <stop stopColor="var(--chart-1)" stopOpacity=".22" />
              <stop offset="1" stopColor="var(--chart-1)" stopOpacity=".02" />
            </linearGradient>
          </defs>
          <path d={`${curve} L100,100 L0,100 Z`} fill={`url(#${fill})`} />
          <path
            d={curve}
            vectorEffect="non-scaling-stroke"
            fill="none"
            stroke="var(--chart-1)"
            strokeWidth="2"
          />
        </svg>
        {values.map(({ day, count }, i) => (
          <time
            key={day}
            dateTime={day}
            style={{ left: `${width * i}%` }}
            title={`${day} · ${count} 次`}
          >
            <i style={{ top: `${y(count)}%` }} />
            <span>{weekday.format(new Date(day))}</span>
          </time>
        ))}
      </div>
      {visible && (
        <dl className={styles.values}>
          {values.map(({ day, count }) => (
            <div key={day}>
              <dt>{day}</dt>
              <dd>{count} 次</dd>
            </div>
          ))}
        </dl>
      )}
    </Panel>
  );
}
