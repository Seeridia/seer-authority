"use client";
import { ShieldCheck } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useEffectEvent,
  useRef,
  useState,
} from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { type ProofFields, VerificationForm } from "@/components/verification";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import type { Admin, Command, Result } from "./model";

type Direct<T> = Pick<Command, "path" | "method" | "body" | "version" | "summary"> & {
  accept: string;
  onSuccess: (response: T) => void;
  onError?: (error: ApiIssue) => void;
  onCancel?: () => void;
};
type Context = {
  admin: Admin;
  revision: number;
  refresh: () => void;
  logout: () => void;
  logoutError: string;
  confirm: (command: Command) => void;
  execute: <T>(command: Direct<T>) => void;
  actionPending: boolean;
  message?: { text: string; reference?: string };
  clearMessage: () => void;
};
const Context = createContext<Context | null>(null);
export function useAdmin() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing console");
  return value;
}
type Pending = Command & {
  key: string;
  formContext: string;
  trigger: HTMLElement | null;
  direct?: Pick<Direct<unknown>, "onSuccess" | "onCancel" | "onError">;
};
type Proof = { challenge: string; expiresAt: string };

function CheckTokenResult({ pending }: { pending: Pending }) {
  const [attempt, retry] = useState(0);
  const [result, setResult] = useState<{
    confirmed: boolean;
    action?: string;
    tokenId?: string;
    operationId?: string;
  } | null>();
  useEffect(() => {
    const controller = new AbortController();
    if (attempt > 0) setResult(undefined);
    api<NonNullable<typeof result>>("admin/tokens/receipt", {
      key: pending.key,
      formContext: pending.formContext,
      signal: controller.signal,
    })
      .then((data) => {
        if (!controller.signal.aborted) setResult(data);
      })
      .catch(() => {
        if (!controller.signal.aborted) setResult(null);
      });
    return () => controller.abort();
  }, [pending, attempt]);
  const issued = result?.action === "token.create" || result?.action === "token.rotate";
  const validId = result?.tokenId && /^[a-f0-9-]{36}$/.test(result.tokenId) ? result.tokenId : null;
  return (
    <>
      <p role="status" className="text-muted-foreground text-sm">
        {result === undefined
          ? "正在查询操作记录…"
          : result?.confirmed
            ? issued
              ? "令牌已签发，无法从操作记录中取回完整值。若未保存，请在令牌详情中轮换或撤销。"
              : "操作已完成。请查看最新的令牌状态。"
            : "暂时无法确认操作结果。请先核对令牌列表，避免重复提交。"}
      </p>
      <DialogFooter>
        {result !== undefined && !result?.confirmed && (
          <Button type="button" variant="outline" onClick={() => retry((n) => n + 1)}>
            重新查询
          </Button>
        )}
        <a
          className={buttonVariants()}
          href={validId ? "/admin/tokens/" + validId : "/admin/tokens"}
        >
          {validId ? "查看令牌" : "查看令牌列表"}
        </a>
      </DialogFooter>
    </>
  );
}

export function ActionProvider({
  admin,
  children,
  onRecheck,
  onEnd,
}: {
  admin: Admin;
  children: ReactNode;
  onRecheck: () => void;
  onEnd: (reason: string) => void;
}) {
  const [logoutError, setLogoutError] = useState("");
  async function logout() {
    try {
      await api("admin/session", { method: "DELETE" });
      onEnd("signed_out");
    } catch (error) {
      if (error instanceof ApiIssue && error.rejectsSession) {
        onEnd(error.detail.code);
        return;
      }
      setLogoutError("退出结果尚未确认，请刷新后核对管理会话。");
    }
  }
  const [revision, change] = useState(0);
  const [current, setCurrent] = useState<Pending>();
  const [proof, setProof] = useState<Proof>();
  const active = useRef<Pending | null>(null);
  const inFlight = useRef(false);
  const [error, fail] = useState<ApiIssue>();
  const [busy, lock] = useState(false);
  const [message, notify] = useState<Context["message"]>();
  useEffect(
    () => () => {
      active.current = null;
    },
    [],
  );
  function refresh() {
    change((v) => v + 1);
  }
  function finish(restore = true) {
    const origin = active.current?.trigger;
    active.current = null;
    setCurrent(undefined);
    setProof(undefined);
    fail(undefined);
    if (restore && origin)
      requestAnimationFrame(() => {
        if (origin.isConnected) origin.focus({ preventScroll: true });
      });
  }
  // Same-document navigation can change the selected client without unmounting this provider.
  // Dismiss the original confirmation and never replay it against the new view.
  const leaveConfirmation = useEffectEvent(() => {
    const command = active.current;
    if (!command || command.direct) return;
    finish(false);
    if (inFlight.current) {
      notify({ text: "操作结果待核对。请查看原对象的操作记录，避免重复提交。" });
    }
  });
  useEffect(() => {
    window.addEventListener("popstate", leaveConfirmation);
    return () => window.removeEventListener("popstate", leaveConfirmation);
  }, []);
  function cancel() {
    if (inFlight.current) return;
    if (unknownToken) {
      location.replace("/admin/tokens");
      return;
    }
    const onCancel = active.current?.direct?.onCancel;
    finish();
    onCancel?.();
  }
  function start(command: Command, direct?: Pending["direct"]) {
    if (active.current || inFlight.current) return;
    notify(undefined);
    fail(undefined);
    const pending: Pending = {
      ...command,
      body: command.body && structuredClone(command.body),
      key: crypto.randomUUID(),
      formContext: admin.formContext,
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
      direct,
    };
    active.current = pending;
    if (direct) void submit(pending);
    else setCurrent(pending);
  }
  function confirm(command: Command) {
    start(command);
  }
  function execute<T>({ onSuccess, onError, onCancel, ...command }: Direct<T>) {
    start(
      { ...command, title: "确认身份", success: "" },
      {
        onSuccess: (response) => onSuccess(response as T),
        onCancel,
        onError,
      },
    );
  }
  async function submit(command: Pending, fields?: ProofFields) {
    if (active.current !== command || inFlight.current) return;
    inFlight.current = true;
    lock(true);
    fail(undefined);
    const { method, key, body, version, formContext, direct } = command;
    let answer: Result;
    let proving = !!fields;
    try {
      if (fields && proof) {
        await api("step-up/verify", {
          method: "POST",
          formContext,
          body: { challenge: proof.challenge, ...fields },
        });
        if (active.current !== command) return;
        proving = false;
      }
      answer = await api<Result>(`admin/${command.path}`, {
        method,
        key,
        body,
        version,
        formContext,
      });
    } catch (error) {
      if (active.current !== command) return;
      const issue = error instanceof ApiIssue ? error : new ApiIssue(0, { code: "unavailable" });
      if (issue.rejectsSession) {
        onEnd(issue.detail.code);
        return;
      }
      const { detail } = issue;
      if (
        detail.code === "step_up_required" &&
        !fields &&
        "challenge" in detail &&
        typeof detail.challenge === "string" &&
        "expiresAt" in detail &&
        typeof detail.expiresAt === "string"
      ) {
        setCurrent(command);
        setProof({ challenge: detail.challenge, expiresAt: detail.expiresAt });
      } else if (
        proving &&
        ["invalid_code", "challenge_expired", "rate_limited"].includes(issue.detail.code)
      ) {
        throw issue;
      } else if (
        direct &&
        command.path.split("/")[0] === "tokens" &&
        (issue.status === 0 || issue.status >= 500)
      ) {
        // Keep the original key and locked draft. Recovery is a GET, never a second write.
        setCurrent(command);
        setProof(undefined);
        fail(issue);
      } else if (direct?.onError) {
        finish();
        direct.onError(issue);
      } else {
        setCurrent(command);
        setProof(undefined);
        fail(issue);
      }
      return;
    } finally {
      inFlight.current = false;
      lock(false);
      if (active.current !== command && !direct) refresh();
    }
    if (active.current !== command) return;
    finish(!direct);
    // Token actions always use fresh proof and never advance the routine
    // verification window. Do not make their one-time reveal depend on a GET.
    if (fields && command.path.split("/")[0] !== "tokens") onRecheck();
    // One-time responses belong only to the page that requested them.
    if (direct) {
      direct.onSuccess(answer);
      return;
    }
    const status =
      answer.delivery === "pending"
        ? "请按操作编号通过受控命令交付并核验应用凭据。"
        : answer.applicationLogout
          ? "暂时无法确认用户是否已在应用内退出。"
          : "";
    notify({ text: command.success + status, reference: answer.operationId });
    command.after?.(answer);
    refresh();
  }
  const unknown = error && (error.status === 0 || error.status >= 500);
  const unknownToken = unknown && current?.direct && current.path.split("/")[0] === "tokens";
  const conflict = error?.status === 412 || error?.status === 409;
  return (
    <Context.Provider
      value={{
        admin,
        revision,
        confirm,
        execute,
        actionPending: busy || !!current,
        refresh,
        message,
        clearMessage: () => notify(undefined),
        logout,
        logoutError,
      }}
    >
      {children}
      <Dialog
        open={!!current}
        onOpenChange={(open) => {
          if (!open && !busy) cancel();
        }}
      >
        <DialogContent
          className={
            proof ? "adm-dialog adm-confirm verification-dialog" : "adm-dialog adm-confirm"
          }
          showCloseButton={!busy && !proof}
        >
          <DialogHeader>
            <DialogTitle>
              {unknownToken ? (
                "核对操作结果"
              ) : proof ? (
                <>
                  <ShieldCheck aria-hidden="true" />
                  确认身份
                </>
              ) : (
                current?.title
              )}
            </DialogTitle>
            <DialogDescription>
              {proof && !current?.direct
                ? `${current?.title} ${current?.summary}`
                : current?.summary}
              {proof && current?.verificationTarget && (
                <span className="mt-2 block wrap-anywhere font-medium text-foreground">
                  {current.verificationTarget}
                </span>
              )}
            </DialogDescription>
          </DialogHeader>
          {unknownToken && current ? (
            <CheckTokenResult key={current.key} pending={current} />
          ) : proof && current ? (
            <VerificationForm
              key={proof.challenge}
              id="one-time"
              query={{
                path: "step-up/verify",
                body: { action: "methods", challenge: proof.challenge },
                formContext: current.formContext,
              }}
              options={() => ({
                path: "step-up/verify",
                body: { action: "options", challenge: proof.challenge },
                formContext: current.formContext,
              })}
              expiresAt={Date.parse(proof.expiresAt)}
              accept={current.direct ? (current.accept ?? "验证并确认") : "验证并确认"}
              cancel={cancel}
              onSessionLost={onEnd}
              onVerify={(fields) => submit(current, fields)}
            />
          ) : (
            <form
              className="grid gap-5"
              onSubmit={(event) => {
                event.preventDefault();
                if (current && !unknown && !conflict && !current.direct) void submit(current);
              }}
            >
              {current?.review}
              {error && (
                <Notice
                  danger
                  message={
                    unknown
                      ? "暂时无法确认结果。请到「操作与通知」核对原操作，避免重复提交。"
                      : explain(error)
                  }
                />
              )}
              <DialogFooter>
                <Button disabled={busy} type="button" variant="outline" onClick={cancel}>
                  {current?.back ?? "取消"}
                </Button>
                {unknown ? (
                  <Button nativeButton={false} render={<a href="/admin/deliveries" />}>
                    检查操作与通知
                  </Button>
                ) : conflict ? (
                  <Button
                    type="button"
                    onClick={() => {
                      cancel();
                      refresh();
                    }}
                  >
                    刷新记录
                  </Button>
                ) : current?.direct ? null : (
                  <Button
                    disabled={busy}
                    variant={current?.danger ? "destructive" : "default"}
                    type="submit"
                  >
                    {busy && <Spinner />}
                    {error ? "重试" : (current?.accept ?? "确认变更")}
                  </Button>
                )}
              </DialogFooter>
            </form>
          )}
        </DialogContent>
      </Dialog>
    </Context.Provider>
  );
}
