"use client";

import { AlertCircleIcon, CheckmarkCircle02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { useCallback, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Skeleton } from "@/components/ui/skeleton";

export { Brand } from "./brand";
export { type WorkspaceItem, WorkspaceShell } from "./workspace-shell";
export type Problem = { code: string; requestId?: string };
export class ApiIssue extends Error {
  constructor(
    readonly status: number,
    readonly detail: Problem,
  ) {
    super(detail.code);
  }
}
export async function api<T>(
  path: string,
  options: {
    method?: string;
    body?: object;
    version?: number | string;
    key?: string;
    formContext?: string;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const { method = "GET", body, version, key, signal } = options;
  try {
    const response = await fetch(`/api/v1/${path}`, {
      method,
      credentials: "same-origin",
      redirect: "error",
      cache: "no-store",
      headers: {
        ...(body ? { "content-type": "application/json" } : {}),
        ...(version ? { "if-match": `"${version}"` } : {}),
        ...(key ? { "idempotency-key": key } : {}),
        ...(options.formContext ? { "x-seer-confirm": `recent.${options.formContext}` } : {}),
      },
      body: body ? JSON.stringify(body) : undefined,
      signal: signal
        ? AbortSignal.any([signal, AbortSignal.timeout(12000)])
        : AbortSignal.timeout(12000),
    });
    const data = response.status === 204 ? {} : await response.json();
    if (!response.ok) throw new ApiIssue(response.status, data);
    return data as T;
  } catch (error) {
    if (error instanceof ApiIssue) throw error;
    throw new ApiIssue(0, { code: "unavailable" });
  }
}
export function explain(error: unknown) {
  const messages: Record<string, string> = {
    login_required: "登录已失效，请重新登录。",
    access_denied: "当前账号没有此操作的权限。",
    invalid_code: "验证码无效或已用过，请等待下一个验证码。",
    step_up_required: "需要重新验证本次操作。",
    challenge_expired: "验证已过期，请重新发起操作。",
    admin_session_required: "管理会话已到期，请重新验证。",
    admin_session_changed: "管理会话已更换。请刷新页面，重新核对账号和变更内容。",
    invalid_request: "请检查所填内容后重试。",
    invalid_query: "筛选条件无效，请重新选择。",
    not_found: "记录已变更或不可见。",
    rate_limited: "操作过于频繁，请稍后重试。",
    inactive_token: "令牌状态已变化，请刷新后重试。",
    approval_expired: "这次请求已失效，请让客户端重新提交。",
    out_of_scope: "这次更改会影响授权范围外的应用。",
    group_exists: "该组标识已被使用。",
    client_exists: "另一个客户端已使用此回调地址，请为当前客户端设置独立回调。",
    last_administrator: "须保留至少一位可恢复的管理员。",
    version_conflict: "记录已被更新。请刷新后核对最新内容。",
    membership_changed: "成员关系已变化，请刷新后重试。",
    role_changed: "管理角色已变化，请刷新后重试。",
    recovery_required: "对方需要先验证邮箱、绑定验证器并保留密码登录。",
    delivery_pending: "请先完成待处理的凭据交付和核验。",
    idempotency_conflict: "这次操作的内容已变化，请重新确认。",
    invalid_client_policy: "请核对回调地址、授权范围和访问策略，确认所选权限组存在。",
    unavailable: "暂时无法确认结果。请重试或刷新核对。",
  };
  return (
    messages[error instanceof ApiIssue ? error.detail.code : "unavailable"] ??
    "请求未完成，请刷新后重试。"
  );
}
export function useResource<T>(path: string | null, refresh = 0, readBody?: string) {
  const [tick, setTick] = useState(0);
  const retry = useCallback(() => setTick((n) => n + 1), []);
  const [state, set] = useState<{ key: string; path: string; data?: T; error?: ApiIssue }>();
  const resource = JSON.stringify([path, readBody]);
  const key = `${refresh}.${tick}.${resource}`;
  useEffect(() => {
    if (!path) return;
    const controller = new AbortController();
    api<T>(path, {
      signal: controller.signal,
      ...(readBody ? { method: "POST", body: JSON.parse(readBody) } : {}),
    })
      .then((data) => {
        if (!controller.signal.aborted) set({ data, key, path: resource });
      })
      .catch((error) => {
        if (!controller.signal.aborted) set({ error, key, path: resource });
      });
    return () => controller.abort();
  }, [path, key, resource, readBody]);
  return {
    // Preserve the invoking element and its sheet only while revalidating the same resource.
    data: state?.path === resource ? state.data : undefined,
    refreshing: state?.path === resource && state.key !== key,
    error: state?.key === key ? state.error : undefined,
    retry,
  };
}
export function Notice({
  message,
  danger = false,
  reference,
}: {
  message: string;
  danger?: boolean;
  reference?: string;
}) {
  return (
    <Alert variant={danger ? "destructive" : "default"} role={danger ? "alert" : "status"}>
      <HugeiconsIcon icon={danger ? AlertCircleIcon : CheckmarkCircle02Icon} aria-hidden="true" />
      <AlertTitle>{message}</AlertTitle>
      {reference && (
        <AlertDescription>
          <span className="break-all text-xs">操作编号 {reference}</span>
        </AlertDescription>
      )}
    </Alert>
  );
}
export function Loading({ error, retry }: { error?: ApiIssue; retry: () => void }) {
  if (error)
    return (
      <div className="grid gap-3">
        <Notice danger message={explain(error)} />
        <Button
          className="justify-self-start"
          variant="outline"
          onClick={() =>
            error.status === 401 || error.status === 403 ? location.reload() : retry()
          }
        >
          <HugeiconsIcon icon={RefreshIcon} data-icon="inline-start" />
          重新加载
        </Button>
      </div>
    );
  return (
    <div className="grid gap-3" aria-busy="true">
      <span className="sr-only">正在加载</span>
      <Skeleton className="h-12 w-full" />
      <Skeleton className="h-24 w-full" />
    </div>
  );
}
export function Nothing({ title, hint }: { title: string; hint?: string }) {
  return (
    <Empty>
      <EmptyHeader>
        <EmptyTitle>{title}</EmptyTitle>
        {hint && <EmptyDescription>{hint}</EmptyDescription>}
      </EmptyHeader>
    </Empty>
  );
}
export function when(timestamp: string) {
  return new Date(timestamp).toLocaleString("zh-CN", {
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    hour12: false,
  });
}
export function useRestoreGuard() {
  useEffect(() => {
    function restore(e: PageTransitionEvent) {
      if (e.persisted) location.reload();
    }
    window.addEventListener("pageshow", restore);
    return () => window.removeEventListener("pageshow", restore);
  }, []);
}
