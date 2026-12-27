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

export function problem(status: number) {
  if (status === 429) return "尝试次数过多，请稍后再试。";
  if (status === 401 || status === 403)
    return "无法确认你的身份，请检查密码和验证方式，或重新登录。";
  if (status === 0) return "连接中断，无法确认操作结果，请刷新后检查。";
  if (status >= 500) return "服务暂时不可用，请稍后再试。";
  return "请检查输入内容，或重新发起请求。";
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
