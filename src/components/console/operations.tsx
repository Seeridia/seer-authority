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
  SlidersHorizontal,
  UsersRound,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Loading, Nothing, useResource, when } from "@/components/workspace";
import { AuditLink, Choice, Details, Heading, Hint, Status, Task, Tile, useList } from "./common";
import {
  clock,
  type Delivery,
  eventNames,
  type Notifications,
  type Operation,
  short,
} from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

const states = { pending: "待交付", unknown: "待核实", done: "已完成", failed: "失败" };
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
  if (result.error?.status === 404) return <p className="adm-note">没有可查看的本人操作记录。</p>;
  if (!result.data) return <Loading {...result} />;
  const op = result.data;
  const n = op.notifications;
  return (
    <>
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
        <p className="adm-note">结果尚未确认。请先核实原操作，不要重复提交。</p>
      )}
      <div className="adm-between">
        {full && (
          <a className="adm-link" href={`/admin/audit?operationId=${id}`}>
            查看相关日志
          </a>
        )}
        <Button variant="outline" onClick={result.retry}>
          <RefreshCw data-icon="inline-start" />
          刷新进度
        </Button>
      </div>
    </>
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

function FailureList({ items }: { items: Delivery[] }) {
  const { confirm, refresh } = useAdmin();
  const [id, select] = useState("");
  const selected = items.find((item) => item.id === id);
  if (!selected)
    return (
      <>
        {!items.length ? (
          <Nothing title="暂无投递失败" hint="达到自动重试上限后，通知会出现在这里。" />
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
        <Button variant="outline" onClick={refresh}>
          刷新状态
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
        <a className="adm-link" href={`/admin/audit?operationId=${selected.operationId}`}>
          核实原操作
        </a>
      )}
      <div className="adm-between">
        <Button variant="outline" onClick={() => select("")}>
          返回
        </Button>
        <Button
          onClick={() =>
            confirm({
              title: "重新投递撤权通知？",
              summary: `仅向 ${name} 重投这条通知，清理对应的旧会话。不会重做原操作，也不会撤销新的授权。`,
              path: `deliveries/${selected.id}/retry`,
              method: "POST",
              version: selected.version,
              success: "通知已重新入队。",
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
  const [filters, filter] = useState(false);
  const deliveries = useResource<DeliveriesResult>("admin/deliveries", revision);
  const result = list.result;
  const unknown = result.data?.items.find((item) => item.state === "unknown");
  return (
    <Screen
      page="deliveries"
      tools={
        <Button variant="ghost" size="icon" aria-label="筛选操作" onClick={() => filter(true)}>
          <SlidersHorizontal />
        </Button>
      }
    >
      <Heading title="操作与通知" description="追踪每次变更是否生效，以及外部应用是否已收到通知。">
        <AuditLink />
      </Heading>
      <div className="adm-split adm-operations">
        <section className="adm-card adm-operations-list">
          <div className="adm-between">
            <h2>最近操作</h2>
            <button type="button" className="adm-link" onClick={() => filter(true)}>
              {Object.hasOwn(states, list.value("state"))
                ? states[list.value("state") as Operation["state"]]
                : "筛选"}
            </button>
          </div>
          {!result.data ? (
            <Loading {...result} />
          ) : !result.data.items.length ? (
            <Nothing title="暂无操作" hint="这里仅显示你发起的管理操作。" />
          ) : (
            <div className="adm-rows">
              {result.data.items.map((op) => (
                <button type="button" className="adm-row" key={op.id} onClick={() => select(op.id)}>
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
                      {short(op.id)} · <span className="adm-wide">{admin.name} · </span>
                      {clock(op.createdAt)}
                    </small>
                  </span>
                  <Status tone={tones[op.state]}>{states[op.state]}</Status>
                  <ChevronRight />
                </button>
              ))}
            </div>
          )}
          {result.data && result.data.total > 6 && list.pager(`共 ${result.data.total} 条操作`)}
        </section>
        <div className="adm-stack">
          {deliveries.data ? (
            <NoticeStats stats={deliveries.data.notifications} open={() => show(true)} />
          ) : (
            <Loading {...deliveries} />
          )}
          {unknown && (
            <Hint title="结果尚未确认" icon={CircleHelp}>
              服务器未及时回复，不代表变更失败。请核实原操作结果，再决定是否继续。
              <button className="adm-link" type="button" onClick={() => select(unknown.id)}>
                核实 {short(unknown.id)}
              </button>
            </Hint>
          )}
        </div>
      </div>
      <p className="adm-note">
        <Info />
        授权撤回生效后，应用通知会单独发送。通知失败不会恢复原来的权限。
      </p>
      <Task
        open={filters}
        close={() => filter(false)}
        title="筛选操作"
        description="仅列出你发起的管理操作。"
      >
        <Choice
          label="操作状态"
          items={{ "": "所有状态", ...states }}
          value={list.value("state")}
          onChange={(e) => {
            list.apply({ state: e.target.value });
            filter(false);
          }}
        />
      </Task>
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
        description="仅显示最近 100 条失败通知，不限于过去 24 小时。重投前请先核对原操作。"
      >
        {message && <p role="status">{message.text}</p>}
        {deliveries.data ? (
          <FailureList items={deliveries.data.items} />
        ) : (
          <Loading {...deliveries} />
        )}
      </Task>
    </Screen>
  );
}
