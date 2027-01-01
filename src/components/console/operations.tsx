"use client";

import {
  BellRing,
  ChevronRight,
  CircleHelp,
  ContactRound,
  Info,
  KeyRound,
  RefreshCw,
  Shield,
  UsersRound,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { Loading, Nothing, useResource, when } from "@/components/workspace";
import styles from "./audit.module.css";
import {
  AuditLink,
  Choice,
  Details,
  FieldPlaceholders,
  Hint,
  RowPlaceholders,
  Status,
  Task,
  Tile,
} from "./common";
import {
  clock,
  type Delivery,
  day,
  eventNames,
  type Notifications,
  type Operation,
  short,
} from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";
import { useList } from "./use-list";

const states = { pending: "凭据待交付", unknown: "交付待核实", done: "已完成", failed: "失败" };
const tones = {
  pending: "info",
  unknown: "warning",
  done: "success",
  failed: "destructive",
} as const;
function operationIcon(action: string) {
  if (action.startsWith("member.")) return UsersRound;
  if (action.startsWith("group.")) return ContactRound;
  if (action.startsWith("notice.")) return BellRing;
  if (action === "client.rotate") return KeyRound;
  return Shield;
}

export function OperationStatus({ id, full = false }: { id: string; full?: boolean }) {
  const { revision } = useAdmin();
  const result = useResource<Operation>(`admin/operations/${id}`, revision);
  if (result.error?.status === 404)
    return <p className="adm-note">找不到这条操作记录。你只能查看自己发起的操作。</p>;
  const pendingLayout = (
    <FieldPlaceholders
      labels={
        full
          ? ["操作", "操作编号", "操作时间", "对象", "中心操作", "撤权通知"]
          : ["中心操作", "撤权通知"]
      }
    />
  );
  if (!result.data) return <Loading {...result} skeleton={pendingLayout} />;
  const op = result.data;
  const n = op.notifications;
  return (
    <Loading {...result} skeleton={pendingLayout}>
      {full && (
        <Details
          items={[
            ["操作", eventNames[op.action] ?? op.action],
            ["操作编号", id],
            ["操作时间", when(op.createdAt)],
            ["对象", op.target],
          ]}
        />
      )}
      <Details
        items={[
          ["中心操作", states[op.state]],
          [
            "撤权通知",
            n.total
              ? `已送达 ${n.confirmed} · 待确认 ${n.pending} · 失败 ${n.failed}`
              : "无关联通知",
          ],
        ]}
      />
      {op.state === "unknown" && (
        <p className="adm-note">凭据交付结果待核实。请按操作编号核对原交付文件，勿重复签发。</p>
      )}
      {n.total > 0 && (
        <p className="adm-note">通知回执仅表示应用是否收到通知，无法据此确认应用内的会话已结束。</p>
      )}
      <div className="adm-between">
        {full && (
          <a className="adm-link" href={`/admin/audit?operationId=${id}&from=deliveries`}>
            查看相关日志
          </a>
        )}
        <Button variant="outline" onClick={result.retry} disabled={result.refreshing}>
          <RefreshCw data-icon="inline-start" />
          {result.refreshing ? "刷新中…" : "刷新进度"}
        </Button>
      </div>
    </Loading>
  );
}

function NoticeStats({ stats, open }: { stats: Notifications; open: () => void }) {
  const counts = [
    { label: "已送达", count: stats.confirmed, tone: "success" },
    { label: "等待确认", count: stats.pending, tone: "warning" },
    { label: "发送失败", count: stats.failed, tone: "destructive" },
  ];
  return (
    <section className="adm-card adm-stats">
      <div className="adm-between">
        <h2>撤权通知</h2>
        <small>最近 24 小时</small>
      </div>
      <div className="adm-wide adm-count">
        <strong>
          {stats.confirmed} / {stats.total}
        </strong>
        <small>已送达</small>
      </div>
      <div className="adm-wide adm-bar" aria-hidden="true">
        {counts.map(
          (item) =>
            item.count > 0 && (
              <span
                key={item.tone}
                style={{ flex: item.count, background: `var(--${item.tone})` }}
              />
            ),
        )}
      </div>
      <dl>
        {counts.map((item) => (
          <div key={item.tone} data-tone={item.tone}>
            <dt>{item.label}</dt>
            <dd>{item.count}</dd>
          </div>
        ))}
      </dl>
      <Button onClick={open} variant="outline">
        <RefreshCw data-icon="inline-start" className="adm-wide" />
        处理失败通知
      </Button>
    </section>
  );
}
type DeliveriesResult = { since: string; notifications: Notifications; items: Delivery[] };

function FailureList({
  items,
  retry,
  refreshing,
}: {
  items: Delivery[];
  retry: () => void;
  refreshing: boolean;
}) {
  const { confirm } = useAdmin();
  const [id, select] = useState("");
  const selected = items.find((item) => item.id === id);
  if (!selected)
    return (
      <>
        {!items.length ? (
          <Nothing title="暂无发送失败的通知" hint="达到自动重试上限后，通知会出现在这里。" />
        ) : (
          <div className="adm-rows">
            {items.map((item) => (
              <button
                className="adm-row"
                type="button"
                key={item.id}
                onClick={() => select(item.id)}
              >
                <Tile icon={BellRing} tone="destructive" />
                <span className="adm-label">
                  <strong>{item.clientName ?? short(item.clientId)}</strong>
                  <small>
                    {item.attempts} 次尝试 · {when(item.due)}
                  </small>
                </span>
                <ChevronRight />
              </button>
            ))}
          </div>
        )}
        <Button variant="outline" disabled={refreshing} onClick={retry}>
          {refreshing ? "刷新中…" : "刷新状态"}
        </Button>
      </>
    );
  const name = selected.clientName ?? selected.clientId;
  return (
    <>
      <Details
        items={[
          ["应用", name],
          ["创建时间", when(selected.createdAt)],
          ["尝试次数", selected.attempts],
          ["操作编号", selected.operationId],
        ]}
      />
      {selected.operationId && (
        <a
          className="adm-link"
          href={`/admin/audit?operationId=${selected.operationId}`}
          target="_blank"
          rel="noopener noreferrer"
        >
          核实原操作<span className="sr-only">（新标签页）</span>
        </a>
      )}
      <div className="adm-between">
        <Button variant="outline" onClick={() => select("")}>
          返回
        </Button>
        <Button
          disabled={refreshing}
          onClick={() =>
            confirm({
              title: "重新投递撤权通知？",
              summary: `将重新向「${name}」发送这条撤权通知。不会重复原操作，也不会撤销之后授予的权限。`,
              review: (
                <Details
                  items={[
                    ["原操作编号", selected.operationId],
                    ["通知创建时间", when(selected.createdAt)],
                    ["已尝试", `${selected.attempts} 次`],
                  ]}
                />
              ),
              path: `deliveries/${selected.id}/retry`,
              method: "POST",
              version: selected.version,
              success: "通知已排队等待重新发送。",
              after: () => select(""),
            })
          }
        >
          重新投递
        </Button>
      </div>
    </>
  );
}
export function Deliveries() {
  const { admin, revision, message } = useAdmin();
  const list = useList<Operation>("operations", ["state"], 6);
  const params = useSearchParams();
  const [failures, show] = useState(params.get("failed") === "1");
  const [selected, select] = useState<string>();
  const filtered = !!(list.current || list.value("cursor"));
  const deliveries = useResource<DeliveriesResult>("admin/deliveries", revision);
  const result = list.result;
  const unknown = result.data?.items.find((item) => item.state === "unknown");
  return (
    <Screen
      page="deliveries"
      title="操作与通知"
      actions={
        <div className="adm-wide">
          <AuditLink />
        </div>
      }
    >
      <div className="adm-split adm-operations">
        <section className={`adm-card adm-operations-list ${styles.operations}`}>
          <div className="adm-between">
            <h2>我最近的操作</h2>
            <Choice
              label="操作状态"
              items={{ "": "所有状态", ...states }}
              value={list.value("state")}
              onChange={(e) => list.apply({ state: e.target.value })}
            />
          </div>
          {result.error && filtered && (
            <button type="button" className="adm-link" onClick={list.reset}>
              清除筛选
            </button>
          )}
          <Loading {...result} skeleton={<RowPlaceholders status />}>
            {result.data &&
              (!result.data.items.length ? (
                <div className={styles.empty} role="status">
                  <Nothing
                    title={filtered ? "没有符合条件的操作" : "暂无操作记录"}
                    hint="这里只显示你发起的操作。其他管理员的操作可在审计日志中查看。"
                  />
                  {filtered && (
                    <Button variant="outline" onClick={list.reset}>
                      查看全部操作
                    </Button>
                  )}
                </div>
              ) : (
                <div className={`adm-rows ${styles.rows}`}>
                  {result.data.items.map((op) => (
                    <button
                      type="button"
                      className="adm-row"
                      key={op.id}
                      onClick={() => select(op.id)}
                    >
                      <span className="adm-wide">
                        <Tile
                          icon={operationIcon(op.action)}
                          tone={
                            op.state === "unknown"
                              ? "warning"
                              : op.state === "failed"
                                ? "destructive"
                                : "muted"
                          }
                        />
                      </span>
                      <span className="adm-label">
                        <strong>{eventNames[op.action] ?? op.action}</strong>
                        <small>
                          <time dateTime={op.createdAt}>
                            {day(op.createdAt)} {clock(op.createdAt)}
                          </time>
                          <span className="adm-wide">
                            {" "}
                            · {admin.name} · {short(op.id)}
                          </span>
                        </small>
                        {op.notifications.failed > 0 && (
                          <small className={styles.failed}>
                            {op.notifications.failed} 条撤权通知发送失败
                          </small>
                        )}
                      </span>
                      <Status tone={tones[op.state]}>{states[op.state]}</Status>
                      <ChevronRight />
                    </button>
                  ))}
                </div>
              ))}
          </Loading>
          {result.data &&
            !!result.data.items.length &&
            (result.data.total > 6 || list.value("cursor")) &&
            list.pager(`共 ${result.data.total} 条操作`)}
        </section>
        <div className="adm-stack">
          <Loading {...deliveries} skeleton={<NotificationSkeleton />}>
            {deliveries.data && (
              <NoticeStats stats={deliveries.data.notifications} open={() => show(true)} />
            )}
          </Loading>
          {unknown && (
            <Hint title="凭据交付结果待核实" icon={CircleHelp}>
              请按操作编号核对原交付文件。确认结果前，请勿重复签发凭据。
              <button className="adm-link" type="button" onClick={() => select(unknown.id)}>
                核实 {short(unknown.id)}
              </button>
            </Hint>
          )}
        </div>
      </div>
      <p className="adm-note">
        <Info />
        撤回授权后，系统会另行通知应用。发送失败不会恢复授权，通知送达也不代表用户已在应用内退出。
      </p>
      <Task open={!!selected} close={() => select(undefined)} title="操作详情">
        {selected && <OperationStatus id={selected} full />}
      </Task>
      <Task
        open={failures}
        close={() => {
          show(false);
          if (params.has("failed")) {
            const q = new URLSearchParams(params);
            q.delete("failed");
            window.history.replaceState(null, "", location.pathname + (q.size ? `?${q}` : ""));
          }
        }}
        title="处理失败通知"
        description="最多显示全平台 100 条发送失败的通知，不限于最近 24 小时。重新投递前请核对原操作。"
      >
        {message && <p role="status">{message.text}</p>}
        <Loading {...deliveries} skeleton={<RowPlaceholders />}>
          {deliveries.data && (
            <FailureList
              items={deliveries.data.items}
              retry={deliveries.retry}
              refreshing={deliveries.refreshing}
            />
          )}
        </Loading>
      </Task>
    </Screen>
  );
}

function NotificationSkeleton() {
  return (
    <section className="adm-card adm-stats">
      <div className="adm-between">
        <h2>撤权通知</h2>
        <small>最近 24 小时</small>
      </div>
      <div className="adm-wide adm-count">
        <strong>
          <Placeholder className="sk-value" />
        </strong>
      </div>
      <div className="adm-wide adm-bar">
        <Placeholder className="sk-chart" />
      </div>
      <dl>
        {["已送达", "等待确认", "发送失败"].map((label) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>
              <Placeholder className="sk-value" />
            </dd>
          </div>
        ))}
      </dl>
      <Placeholder className="sk-field" />
    </section>
  );
}
