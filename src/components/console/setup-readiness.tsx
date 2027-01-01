"use client";

import { ArrowUpRight, CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import { Button } from "@/components/ui/button";
import type { Application } from "@/lib/policy";
import { deliveryStatus } from "./application-model";
import { Panel, type Snapshot } from "./blocks";
import { ClientToggle, DeliveryAction } from "./client-lifecycle";
import { Status } from "./common";
import type { Client } from "./model";
import styles from "./setup.module.css";
import {
  docs,
  type SetupChoices,
  sdkOrigin,
  settingsPath,
  type setupChecks,
  usesSdk,
} from "./setup-model";

function VerifyLogin({
  app,
  choices,
  frame,
  origins,
}: {
  app: Application;
  choices: SetupChoices;
  frame?: string;
  origins: string[];
}) {
  const sdk = usesSdk(choices.mode);
  const site =
    choices.mode === "embedded" ? sdkOrigin(app, frame, origins) : sdk ? sdkOrigin(app) : undefined;
  return (
    <Panel title="在应用中确认登录结果">
      <ol className={styles.verify}>
        <li>
          在独立浏览器窗口打开「{app.name}」。
          {sdk && (
            <>
              登录前，应用的 <code>GET /auth/session</code> 应返回 <code>anonymous</code>。
            </>
          )}
          用允许访问的测试账户登录。
        </li>
        <li>
          {sdk ? (
            <>
              登录后刷新原页面，确认应用后端的 <code>GET /auth/session</code> 返回的{" "}
              <code>status</code> 为 <code>authenticated</code>
              。访问受保护的业务接口，核对账户与登录时一致。
            </>
          ) : (
            "确认回调返回应用，刷新受保护页面，核对应用后端识别的账户与登录时一致。"
          )}
        </li>
        <li>
          确认会话后再恢复对应账户的任务。退出应用后，受保护页面应重新要求登录。
          {sdk && (
            <>
              会话状态应恢复为 <code>anonymous</code>。
            </>
          )}
        </li>
      </ol>
      <div className="sa-buttons">
        {site && (
          <a href={site} target="_blank" rel="noreferrer">
            打开应用站点 · {new URL(site).host} <ArrowUpRight aria-hidden />
          </a>
        )}
        <a href={settingsPath(app.id, "logs", choices)}>核对应用访问记录</a>
        {sdk && (
          <a
            href={`${docs}troubleshooting/?version=${choices.version}#session-check`}
            target="_blank"
            rel="noreferrer"
          >
            排查本站会话 <ArrowUpRight aria-hidden />
          </a>
        )}
      </div>
      <p>控制台只能核对访问记录。应用是否已建立会话，需由应用后端确认。</p>
    </Panel>
  );
}

export function Readiness({
  app,
  item,
  choices,
  groups,
  scope,
  issues,
  frame,
  origins,
  refreshing,
  check,
  receipt,
  previous,
}: {
  app: Application;
  item: Client;
  choices: SetupChoices;
  groups: Snapshot["groups"];
  scope: string;
  issues: ReturnType<typeof setupChecks>;
  frame?: string;
  origins: string[];
  refreshing: boolean;
  check: () => void;
  receipt: () => void;
  previous: () => void;
}) {
  const config = settingsPath(app.id, "config", choices);
  const rows = [
    {
      label: "凭据交付",
      value: deliveryStatus(item).label,
      issue: issues.credential,
      fix: <DeliveryAction item={item} config={config} receipt={receipt} />,
    },
    {
      label: "应用配置",
      value: "客户端与完整的 HTTPS 回调地址已经登记。",
      issue: issues.config,
      fix: <a href={`${config}#client-callbacks`}>核对接入配置</a>,
    },
    ...(choices.mode === "embedded"
      ? [
          {
            label: "同页登录",
            value: "已允许回调地址所在的网站嵌入登录。",
            issue: issues.embed,
            fix: <a href={`${config}#client-embedding`}>核对允许嵌入的来源</a>,
          },
        ]
      : []),
    {
      label: "访问策略",
      value: `已发布 · ${scope}`,
      issue: issues.access,
      fix: <a href={settingsPath(app.id, "access", choices)}>设置访问权限</a>,
    },
  ];
  const count = rows.filter((row) => row.issue).length;
  const result = refreshing
    ? "正在检查接入配置…"
    : count
      ? `还有 ${count} 项需要处理`
      : app.enabled
        ? "已启用，请验证实际登录"
        : "登记信息检查通过，可以启用";
  return (
    <>
      <Panel
        title={result}
        action={
          !refreshing && (
            <Status tone={count ? "warning" : "success"}>
              {count ? "待处理" : app.enabled ? "已启用" : "可启用"}
            </Status>
          )
        }
      >
        <p role="status">
          {refreshing
            ? "正在读取凭据状态和最新发布的访问策略。"
            : "这里只检查已登记的配置，不会发起登录，也不会修改应用。"}
        </p>
        {!refreshing && (
          <ul className={styles.checks}>
            {rows.map((row) => (
              <li key={row.label} data-issue={!!row.issue}>
                <span className={styles.icon}>
                  {row.issue ? <CircleAlert aria-hidden /> : <CheckCircle2 aria-hidden />}
                </span>
                <div>
                  <strong>{row.label}</strong>
                  <p>{row.issue || row.value}</p>
                  {row.issue && row.fix}
                </div>
                <Status tone={row.issue ? "warning" : "success"}>
                  {row.issue ? "待处理" : "已通过"}
                </Status>
              </li>
            ))}
          </ul>
        )}
        <div className={styles.actions}>
          <Button variant="ghost" onClick={previous}>
            上一步
          </Button>
          <Button
            variant={count || app.enabled ? "default" : "ghost"}
            disabled={refreshing}
            onClick={check}
          >
            <RefreshCw aria-hidden />
            {refreshing ? "正在检查…" : "重新检查"}
          </Button>
          {!app.enabled && !count && !refreshing && (
            <ClientToggle
              item={item}
              groups={groups}
              scope={scope}
              disabled={refreshing}
              issues={issues}
            />
          )}
        </div>
      </Panel>
      {app.enabled && !refreshing && !count && (
        <VerifyLogin app={app} choices={choices} frame={frame} origins={origins} />
      )}
    </>
  );
}
