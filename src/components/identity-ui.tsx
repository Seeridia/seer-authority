"use client";
import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Spinner } from "@/components/ui/spinner";

export async function postIdentity(action: string, body: object) {
  try {
    const response = await fetch(`/api/v1/identity/${action}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      redirect: "error",
      cache: "no-store",
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    return { ok: response.ok, status: response.status, data: await response.json() };
  } catch {
    return { ok: false, status: 0, data: { code: "unknown" } };
  }
}

export type LoginConnection = { id: string; label: string };

type ConnectionAction =
  | {
      action: "begin";
      target: string;
      flow?: string;
      operation: "link" | "unlink";
      portal: boolean;
    }
  | { action: "authorize" | "confirm" | "cancel"; ticket: string };

export function temporaryFailure(status: number) {
  return status === 0 || status === 429 || status >= 500;
}

export function connectionFailure(status: number, code: unknown) {
  const result = temporaryFailure(status)
    ? "unavailable"
    : status === 409 && code === "identity_taken"
      ? "occupied"
      : "failed";
  window.location.replace(`/sign-in/link?result=${result}`);
}

export async function connectionAction(body: ConnectionAction) {
  const { ok, status, data } = await postIdentity("connections", body);
  if (!ok || typeof data.location !== "string") return connectionFailure(status, data.code);
  if (body.action === "begin") window.location.assign(data.location);
  else window.location.replace(data.location);
}

export function problem(status: number) {
  if (status === 429) return "尝试次数过多，请稍后再试。";
  if (status === 401 || status === 403) return "身份验证未通过，请核对验证信息或重新登录。";
  if (status === 0) return "无法确认操作结果，请先检查操作是否已生效。";
  if (status >= 500) return "服务暂时不可用，请稍后再试。";
  return "请检查输入内容后重试。";
}
export function Issue({ message }: { message: string }) {
  return message ? (
    <Alert variant="destructive">
      <AlertDescription>{message}</AlertDescription>
    </Alert>
  ) : null;
}
export function Submit({
  busy,
  disabled,
  label,
}: {
  busy: boolean;
  disabled?: boolean;
  label: string;
}) {
  const [ready, setReady] = useState(false);
  useEffect(() => setReady(true), []);
  return (
    <Button type="submit" disabled={!ready || busy || disabled} className="submit-action" size="lg">
      {busy && <Spinner />}
      {label}
    </Button>
  );
}
export function ReturnLink({
  href = "/sign-in",
  label = "返回登录",
}: {
  href?: string;
  label?: string;
}) {
  return (
    <Link className="auth-back" href={href} prefetch={false}>
      {label.startsWith("返回") && <ArrowLeft size={15} aria-hidden="true" />}
      {label}
    </Link>
  );
}
