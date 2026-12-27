"use client";

import { ChevronRight, Fingerprint } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { postIdentity, problem } from "./identity-ui";
import { Button } from "./ui/button";
import { Separator } from "./ui/separator";
import { Spinner } from "./ui/spinner";
import type { BrowserPrompt } from "./verification";

export async function credentialPrompt(
  kind: "register" | "login",
  data: object,
  prompt?: BrowserPrompt,
) {
  const browser = await import("@simplewebauthn/browser");
  if (!browser.browserSupportsWebAuthn()) return "此浏览器不支持通行密钥，请换用其他登录方式。";
  const start = await postIdentity(`passkey/${kind}-options`, data);
  if (!start.ok) return problem(start.status);
  const { id, options } = start.data;
  try {
    const response =
      kind === "register"
        ? await (prompt
            ? prompt((b) => b.startRegistration({ optionsJSON: options }))
            : browser.startRegistration({ optionsJSON: options }))
        : await browser.startAuthentication({ optionsJSON: options });
    const result = await postIdentity(`passkey/${kind}`, { id, response });
    if (!result.ok)
      return result.status === 403 ? "无法验证通行密钥，请重新发起。" : problem(result.status);
    if (kind === "login") window.location.replace(result.data.location);
    return "";
  } catch {
    await postIdentity("passkey/cancel", { id });
    return "通行密钥操作已取消或未完成，你可以重试。";
  }
}

export type LoginOptionProps = {
  flow?: string;
  githubTicket?: string;
  preferred?: "github" | "passkey";
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onIssue: (issue: string) => void;
};
export function MethodButton({
  method,
  flow,
  githubTicket,
  preferred,
  disabled,
  onBusy,
  onIssue,
  alternative = false,
  outline = false,
  label,
}: LoginOptionProps & {
  method: "github" | "passkey";
  alternative?: boolean;
  outline?: boolean;
  label: string;
}) {
  const [loading, setLoading] = useState(false);
  async function launch() {
    if (disabled || loading) return;
    setLoading(true);
    onIssue("");
    onBusy(true);
    let issue = "";
    try {
      if (method === "passkey") issue = await credentialPrompt("login", { flow, githubTicket });
      else {
        const res = await postIdentity("github/start", { flow });
        if (res.ok && typeof res.data.location === "string")
          window.location.assign(res.data.location);
        else
          issue =
            res.data.code === "expired_flow"
              ? "登录请求已失效，请回到原应用重新登录。"
              : problem(res.status);
      }
    } catch {
      issue = problem(0);
    }
    if (issue) {
      onIssue(issue);
      setLoading(false);
      onBusy(false);
    }
  }
  const autoStart = useEffectEvent(launch);
  const attempted = useRef(false);
  useEffect(() => {
    if (!flow || preferred !== method || disabled || attempted.current) return;
    attempted.current = true;
    // Back, cancel, and tab changes must not reopen a provider or system dialog.
    try {
      if (sessionStorage.getItem("seer.started") === flow) return;
      sessionStorage.setItem("seer.started", flow);
    } catch {
      return;
    }
    void autoStart();
  }, [disabled, flow, method, preferred]);
  return (
    <Button
      type="button"
      variant={outline ? "outline" : "default"}
      className={alternative ? "method-row" : "submit-action"}
      size="lg"
      disabled={disabled || loading}
      onClick={launch}
    >
      {loading ? (
        <Spinner />
      ) : method === "github" ? (
        <span className="github-mark" aria-hidden="true" />
      ) : (
        outline && <Fingerprint aria-hidden="true" />
      )}
      {label}
      {alternative && <ChevronRight size={16} />}
    </Button>
  );
}

export function OtherMethods({ children = "其他登录方式" }: { children?: string }) {
  return (
    <div className="sign-in-divider">
      <Separator />
      {children}
      <Separator />
    </div>
  );
}
