"use client";
import { createContext, type FormEvent, type ReactNode, useContext, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";
import { ApiIssue, api, explain, Notice } from "@/components/workspace";
import { OneTime } from "./gate";
import type { Admin, Command, Result } from "./model";

type Context = {
  admin: Admin;
  revision: number;
  refresh: () => void;
  logout: () => void;
  logoutError: string;
  confirm: (command: Command) => void;
  message?: { text: string; reference?: string };
};
const Context = createContext<Context | null>(null);
export function useAdmin() {
  const value = useContext(Context);
  if (!value) throw new Error("Missing console");
  return value;
}
type Pending = Command & { key: string; formContext: string; trigger: HTMLElement | null };
type Proof = { challenge: string; expiresAt: string };

export function ActionProvider({
  admin,
  children,
  onVerified,
  onLogout,
}: {
  admin: Admin;
  children: ReactNode;
  onVerified: (value: string | null) => void;
  onLogout: () => void;
}) {
  const [logoutError, setLogoutError] = useState("");
  async function logout() {
    try {
      await api("admin/session", { method: "DELETE" });
      onLogout();
    } catch {
      setLogoutError("退出结果尚未确认，请刷新后核对管理会话。");
    }
  }
  const [revision, change] = useState(0);
  const [current, setCurrent] = useState<Pending>();
  const [proof, setProof] = useState<Proof>();
  const [otp, setOtp] = useState("");
  const [error, fail] = useState<ApiIssue>();
  const [busy, lock] = useState(false);
  const [message, notify] = useState<Context["message"]>();
  function refresh() {
    change((v) => v + 1);
  }
  function cancel() {
    const origin = current?.trigger;
    setCurrent(undefined);
    setProof(undefined);
    setOtp("");
    fail(undefined);
    if (origin)
      requestAnimationFrame(() => {
        if (origin.isConnected) origin.focus({ preventScroll: true });
      });
  }
  function confirm(command: Command) {
    notify(undefined);
    setProof(undefined);
    setOtp("");
    fail(undefined);
    setCurrent({
      ...command,
      key: crypto.randomUUID(),
      formContext: admin.formContext,
      trigger: document.activeElement instanceof HTMLElement ? document.activeElement : null,
    });
  }
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!current || busy || unknown || conflict || expired || (proof && otp.length !== 6)) return;
    lock(true);
    fail(undefined);
    try {
      if (proof) {
        await api("step-up/verify", {
          method: "POST",
          formContext: current.formContext,
          body: { challenge: proof.challenge, code: otp },
        });
        setProof(undefined);
      }
      const { method, key, body, version } = current;
      const answer = await api<Result>(`admin/${current.path}`, {
        method,
        key,
        body,
        version,
        formContext: current.formContext,
      });
      const status =
        answer.delivery === "pending"
          ? "请通过受控命令交付凭据。"
          : answer.applicationLogout
            ? "应用本地退出尚未确认。"
            : "";
      notify({ text: current.success + status, reference: answer.operationId });
      if (proof)
        void api<Admin>("admin/session")
          .then((session) => {
            if (session.formContext === admin.formContext) onVerified(session.verifiedAt);
            else onLogout();
          })
          .catch(onLogout);
      current.after?.(answer);
      cancel();
      refresh();
    } catch (error) {
      if (error instanceof ApiIssue && error.detail.code === "step_up_required") {
        setProof(error.detail as unknown as Proof);
        requestAnimationFrame(() => document.getElementById("one-time")?.focus());
      } else {
        if (
          error instanceof ApiIssue &&
          (error.detail.code === "challenge_expired" || error.status === 0)
        )
          setProof(undefined);
        fail(error as ApiIssue);
      }
    } finally {
      lock(false);
      setOtp("");
    }
  }
  const unknown = error && (error.status === 0 || error.status >= 500);
  const conflict = error?.status === 412 || error?.status === 409;
  const changed = error?.detail.code === "admin_session_changed";
  const expired =
    changed || error?.detail.code === "admin_session_required" || error?.status === 401;
  return (
    <Context.Provider value={{ admin, revision, confirm, refresh, message, logout, logoutError }}>
      {children}
      <Dialog
        open={!!current}
        onOpenChange={(open) => {
          if (!open && !busy) cancel();
        }}
      >
        <DialogContent className="adm-dialog adm-confirm" showCloseButton={!busy}>
          <DialogHeader>
            <DialogTitle>{current?.title}</DialogTitle>
            <DialogDescription>{current?.summary}</DialogDescription>
          </DialogHeader>
          <form className="grid gap-5" onSubmit={submit}>
            {current?.review}
            {proof && <OneTime busy={busy} value={otp} change={setOtp} />}
            {error && (
              <Notice
                danger
                message={
                  unknown ? "暂时无法确认结果。请先检查操作与通知，避免重复提交。" : explain(error)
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
              ) : expired ? (
                <Button type="button" onClick={() => location.reload()}>
                  {changed ? "刷新页面" : "重新验证"}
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
              ) : (
                <Button
                  disabled={busy || (!!proof && otp.length !== 6)}
                  variant={current?.danger ? "destructive" : "default"}
                  type="submit"
                >
                  {busy && <Spinner />}
                  {proof ? "验证并确认" : error ? "重试" : (current?.accept ?? "确认变更")}
                </Button>
              )}
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </Context.Provider>
  );
}
