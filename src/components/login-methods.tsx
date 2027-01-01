"use client";

import { ChevronRight, Fingerprint, Globe } from "lucide-react";
import { useEffect, useEffectEvent, useRef, useState } from "react";
import { connectionFailure, postIdentity, problem, temporaryFailure } from "./identity-ui";
import { Button } from "./ui/button";
import { Separator } from "./ui/separator";
import { Spinner } from "./ui/spinner";
import type { BrowserPrompt } from "./verification";

export async function credentialPrompt(
  kind: "register" | "login",
  data: object,
  prompt?: BrowserPrompt,
  onExpired?: () => void,
) {
  const browser = await import("@simplewebauthn/browser");
  if (!browser.browserSupportsWebAuthn()) return "此浏览器不支持通行密钥，请换用其他登录方式。";
  function failed(status: number, code: unknown) {
    if (
      kind === "login" &&
      "linkTicket" in data &&
      data.linkTicket &&
      (code === "invalid_link" || code === "expired_flow" || status === 409)
    ) {
      connectionFailure(status, code);
      return "";
    }
    if (code === "expired_flow" && onExpired) {
      onExpired();
      return "";
    }
    return status === 403 ? "通行密钥验证未通过，请重试。" : problem(status);
  }
  const start = await postIdentity(`passkey/${kind}-options`, data);
  if (!start.ok) return failed(start.status, start.data.code);
  const { id, options } = start.data;
  try {
    const response =
      kind === "register"
        ? await (prompt
            ? prompt((b) => b.startRegistration({ optionsJSON: options }))
            : browser.startRegistration({ optionsJSON: options }))
        : await browser.startAuthentication({ optionsJSON: options });
    const result = await postIdentity(`passkey/${kind}`, { id, response });
    if (!result.ok) return failed(result.status, result.data.code);
    if (kind === "login") window.location.replace(result.data.location);
    return "";
  } catch {
    await postIdentity("passkey/cancel", { id });
    return "通行密钥操作已取消或未完成，你可以重试。";
  }
}

export type LoginOptionProps = {
  flow?: string;
  linkTicket?: string;
  preferred?: string;
  disabled?: boolean;
  onBusy: (busy: boolean) => void;
  onIssue: (issue: string) => void;
  onExpired?: () => void;
};
export function MethodButton({
  method,
  flow,
  linkTicket,
  preferred,
  disabled,
  onBusy,
  onIssue,
  onExpired,
  alternative = false,
  outline = false,
  label,
}: LoginOptionProps & {
  method: string;
  alternative?: boolean;
  outline?: boolean;
  label: string;
}) {
  const [loading, setLoading] = useState(false);
  const trigger = useRef<HTMLButtonElement>(null);
  async function launch() {
    if (disabled || loading) return;
    setLoading(true);
    onIssue("");
    onBusy(true);
    let issue = "";
    try {
      if (method === "passkey")
        issue = await credentialPrompt("login", { flow, linkTicket }, undefined, onExpired);
      else {
        const res = await postIdentity(`${method}/start`, { flow, linkTicket });
        if (res.ok && typeof res.data.location === "string")
          window.location.assign(res.data.location);
        else if (linkTicket && !temporaryFailure(res.status))
          connectionFailure(res.status, res.data.code);
        else if (res.data.code === "expired_flow" && onExpired) onExpired();
        else issue = problem(res.status);
      }
    } catch {
      issue = problem(0);
    }
    if (issue) {
      onIssue(issue);
      setLoading(false);
      onBusy(false);
      requestAnimationFrame(() => trigger.current?.focus());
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
      ref={trigger}
      type="button"
      variant={outline ? "secondary" : "default"}
      data-connection={method}
      className={alternative ? "method-row" : "submit-action h-auto py-2"}
      size="lg"
      disabled={disabled || loading}
      onClick={launch}
    >
      {loading ? (
        <Spinner />
      ) : method === "passkey" ? (
        <Fingerprint aria-hidden="true" />
      ) : (
        <ConnectionMark id={method} />
      )}
      <span>{label}</span>
      {alternative && <ChevronRight size={16} />}
    </Button>
  );
}

export function ConnectionMark({ id }: { id: string }) {
  if (id === "google") return <span className="google-mark" aria-hidden="true" />;
  return id === "github" ? (
    <span className="github-mark" aria-hidden="true" />
  ) : (
    <Globe aria-hidden="true" size={18} />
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
