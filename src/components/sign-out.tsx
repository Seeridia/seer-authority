"use client";

import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export function SignOut() {
  const [state, setState] = useState<"ready" | "submitting" | "failed">("ready");
  async function signOut() {
    setState("submitting");
    try {
      const res = await fetch("/api/auth/sign-out", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: "{}",
        redirect: "error",
      });
      if (res.ok && (await res.json()).success) {
        window.location.replace("/");
        return;
      }
    } catch {
      // An interrupted request gives no evidence that the session has ended.
    }
    setState("failed");
  }
  return (
    <div className="flex flex-col gap-3">
      <Button
        size="lg"
        className="submit-action"
        onClick={signOut}
        disabled={state === "submitting"}
      >
        {state === "submitting" && <Spinner />}退出当前设备
      </Button>
      {state === "failed" && (
        <p role="alert" className="text-sm text-destructive">
          暂时无法确认退出结果，请刷新页面查看。
        </p>
      )}
    </div>
  );
}
