"use client";

import { useRef, useState } from "react";
import { Task } from "@/components/portal/common";
import type { Device } from "@/components/portal/sections";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Spinner } from "@/components/ui/spinner";

export function SignOut({
  target,
  context,
  close,
  finish,
  editing,
}: {
  target: Device | "switch" | "logout";
  context: string;
  close: () => void;
  finish: (destination: "/" | "/sign-in" | "refresh") => void;
  editing: boolean;
}) {
  const [state, setState] = useState<"ready" | "submitting" | "failed">("ready");
  const cancel = useRef<HTMLButtonElement>(null);
  const switching = target === "switch";
  const busy = state === "submitting";
  async function signOut() {
    setState("submitting");
    try {
      const res = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json", "if-match": `"${context}"` },
        body: "{}",
        redirect: "error",
        signal: AbortSignal.timeout(12000),
      });
      if (res.status === 412 || res.status === 401) return finish("refresh");
      if (res.ok && (await res.json()).success) return finish(switching ? "/sign-in" : "/");
    } catch {
      // An interrupted request gives no evidence that the session has ended.
    }
    setState("failed");
  }
  return (
    <Task
      icon="exit-dialog"
      title={switching ? "退出并切换账户？" : "退出这台设备？"}
      description={
        switching
          ? "本机将退出当前账户并结束关联应用的访问。请在登录页使用其他账户登录。其他设备不受影响。"
          : "本机将退出 SEER 并结束对关联应用的访问。应用内可能仍保持登录。其他设备不受影响。"
      }
      close={close}
      initialFocus={cancel}
      busy={busy}
    >
      {editing && <p>退出后，未保存的资料更改将丢失。</p>}
      {typeof target === "object" && (
        <dl className="ac-properties">
          <div>
            <dt>{target.label}</dt>
            <dd>{target.apps.map((app) => app.name).join("、") || "无关联应用"}</dd>
          </div>
        </dl>
      )}
      {state === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          暂时无法确认退出结果。请重试，或刷新页面查看登录状态。
        </p>
      )}
      <DialogFooter>
        <Button type="button" variant="outline" ref={cancel} onClick={close} disabled={busy}>
          取消
        </Button>
        <Button onClick={signOut} disabled={busy}>
          {busy && <Spinner />}
          {switching ? "退出并切换" : "退出当前设备"}
        </Button>
      </DialogFooter>
    </Task>
  );
}
