"use client";

import { AlertCircleIcon, CheckmarkCircle02Icon, RefreshIcon } from "@hugeicons/core-free-icons";
import { HugeiconsIcon } from "@hugeicons/react";
import { createContext, type ReactNode, useCallback, useContext, useEffect, useState } from "react";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { PreviewContext } from "./workspace-preview";

export { Brand } from "./brand";
export type Problem = { code: string; requestId?: string };
export class ApiIssue extends Error {
  constructor(
    readonly status: number,
    readonly detail: Problem,
  ) {
    super(detail.code);
  }

  // A failed verification (e.g. invalid_code) can also be a 403 and is retryable.
  get rejectsSession() {
    return (
      this.status === 401 ||
      ["admin_session_changed", "admin_session_required", "access_denied"].includes(
        this.detail.code,
      )
    );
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
    if (!response.ok) {
      // An intermediary may replace the JSON error. Preserve its HTTP status
      // so a refused session can never be treated as a temporary disconnect.
      const detail = await response.json().catch(() => null);
      const code =
        response.status === 401
          ? "login_required"
          : response.status === 403
            ? "access_denied"
            : "unavailable";
      throw new ApiIssue(response.status, typeof detail?.code === "string" ? detail : { code });
    }
    return (response.status === 204 ? {} : await response.json()) as T;
  } catch (error) {
    if (error instanceof ApiIssue) throw error;
    throw new ApiIssue(0, { code: "unavailable" });
  }
}
export function explain(error: unknown) {
  const messages: Record<string, string> = {
    login_required: "登录已失效，请重新登录。",
    access_denied: "无法执行此操作，请检查登录状态和账户权限。",
    invalid_code: "验证码无效或已用过，请等待下一个验证码。",
    step_up_required: "请再次验证身份以完成此操作。",
    challenge_expired: "验证已过期，请重新发起操作。",
    admin_session_required: "管理会话已到期，请重新验证。",
    admin_session_changed: "管理会话已切换。请刷新页面，重新核对账户和更改内容。",
    invalid_request: "请检查所填内容后重试。",
    invalid_query: "筛选条件无效，请重新选择。",
    not_found: "找不到这条记录，或你无权查看。请刷新后核对。",
    rate_limited: "操作过于频繁，请稍后重试。",
    inactive_token: "令牌当前不支持此操作，请刷新后查看令牌状态。",
    approval_expired: "这次请求已失效，请让客户端重新提交。",
    out_of_scope: "这次更改会影响授权范围外的应用。",
    group_exists: "这个组标识已被使用，请换一个。",
    client_exists: "其他客户端已使用此回调地址，请为当前客户端另设回调地址。",
    last_administrator: "请至少保留一位符合账户恢复条件的管理员。",
    version_conflict: "记录已变更，请刷新核对后再操作。",
    membership_changed: "成员关系已变化，请刷新后核对成员所属的权限组。",
    role_changed: "管理角色已变化，请刷新后核对当前角色。",
    recovery_required:
      "请确认该账户已启用，已设置登录密码并绑定验证器，邮箱已验证且没有待确认的邮箱变更。",
    delivery_pending: "请先完成应用凭据的交付和核验。",
    idempotency_conflict: "提交内容与原请求不一致，请核对后重新确认。",
    invalid_client_policy: "请核对回调地址、授权范围和访问策略，确认所选权限组存在。",
    unavailable: "暂时无法确认结果。请先刷新核对，避免重复提交。",
  };
  return (
    messages[error instanceof ApiIssue ? error.detail.code : "unavailable"] ??
    "请求未完成，请先核对当前状态再重试。"
  );
}
export const ResourceAccessLost = createContext<((code: string) => void) | null>(null);

export function useResource<T>(path: string | null, refresh = 0, readBody?: string) {
  const onAccessLost = useContext(ResourceAccessLost);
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
      .catch((error: ApiIssue) => {
        if (controller.signal.aborted) return;
        if (onAccessLost && (error.status === 401 || error.status === 403)) {
          onAccessLost(error.detail.code);
          return;
        }
        set({ error, key, path: resource });
      });
    return () => controller.abort();
  }, [path, key, resource, readBody, onAccessLost]);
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
export function Loading({
  error,
  retry,
  skeleton,
  children,
}: {
  error?: ApiIssue;
  retry: () => void;
  skeleton?: ReactNode;
  children?: ReactNode;
}) {
  const preview = useContext(PreviewContext);
  const ready = children != null && children !== false;
  if (preview === null && ready) return children;
  if (!ready && error)
    return (
      <div className="grid gap-3">
        <Notice
          danger
          message={
            error.status === 0 || error.status >= 500 || error.detail.code === "unavailable"
              ? "暂时无法加载内容，请稍后重试。"
              : explain(error)
          }
        />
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
    <>
      {(!ready || preview) && skeleton && (
        <>
          <span role="status" className="sr-only">
            正在加载
          </span>
          <div className="sk-region" aria-busy="true" aria-hidden="true" inert>
            {skeleton}
          </div>
        </>
      )}
      {ready && (
        <div hidden={!!preview} className={preview ? undefined : "contents"}>
          {children}
        </div>
      )}
    </>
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
