"use client";

import { Loading, useResource } from "@/components/workspace";
import type { LogoutNotice } from "@/lib/portal";
import { AccountRows, Icon, Panel, Row, StatusBadge } from "./common";

const deliveryStates = {
  pending: { tone: "warning", label: "等待确认" },
  failed: { tone: "danger", label: "发送失败" },
  acknowledged: { tone: "success", label: "已收通知" },
} as const;

const actions: Record<LogoutNotice["action"], string> = {
  "application.logout": "结束应用访问",
  "session.revoke-self": "退出指定设备",
  "session.revoke-others": "退出其他设备",
  "session.revoke-all": "退出所有设备",
  signout: "退出当前设备",
  "consent.withdraw": "撤回授权",
};

export function LogoutNotices({ revision = 0 }: { revision?: number }) {
  const resource = useResource<{ items: LogoutNotice[] }>("me/logout-notices", revision);
  const { data, refreshing, retry } = resource;
  if (!revision && !data?.items.length && !resource.error) return null;
  return (
    <Panel
      title="应用通知"
      className="ac-device-panel"
      action={
        data && (
          <button type="button" className="ac-link" disabled={refreshing} onClick={retry}>
            {refreshing ? "正在刷新…" : "刷新进度"}
          </button>
        )
      }
    >
      <Loading {...resource} skeleton={<AccountRows count={1} badge />}>
        {data &&
          (data.items.length ? (
            <>
              <p>显示近 24 小时内最近的 30 条通知。应用收到通知后，仍可能保持登录。</p>
              <div className="ac-rows" aria-live="polite" aria-busy={refreshing}>
                {data.items.map(({ ref, name, host, state, at, action }) => (
                  <Row
                    key={ref}
                    title={<bdi>{name}</bdi>}
                    icon={<Icon name="bell" />}
                    detail={
                      <>
                        {host && (
                          <>
                            <bdi>{host}</bdi> ·{" "}
                          </>
                        )}
                        {actions[action]} ·{" "}
                        <time dateTime={at}>
                          {new Date(at).toLocaleString("zh-CN", {
                            month: "numeric",
                            day: "numeric",
                            hour: "2-digit",
                            minute: "2-digit",
                            second: "2-digit",
                            hour12: false,
                          })}
                        </time>
                        {state === "failed" && "。请到应用中退出，或联系管理员。"}
                      </>
                    }
                    trailing={
                      <StatusBadge tone={deliveryStates[state].tone}>
                        {deliveryStates[state].label}
                      </StatusBadge>
                    }
                  />
                ))}
              </div>
            </>
          ) : (
            <p role="status">暂无可查询的通知。如需确认退出，请到应用内查看。</p>
          ))}
      </Loading>
    </Panel>
  );
}
