"use client";
import { type ReactNode, useEffect, useRef } from "react";
import { Status } from "./status";
import { Button } from "./ui/button";

export function CreatedAccount({
  destination,
  appName,
  username,
  target,
}: {
  destination: string;
  appName?: string;
  username?: string;
  target?: ReactNode;
}) {
  // The provider has already checked the callback and the access policy.
  // An application session is confirmed only on the application's side.
  const url = new URL(destination, window.location.origin);
  const error = url.searchParams.get("error");
  const failed = error !== null;
  const consent = url.origin === window.location.origin && url.pathname === "/consent";
  const go = () => window.location.replace(destination);
  const action = appName ? (failed ? `返回 ${appName}` : `继续访问 ${appName}`) : "进入个人中心";
  const next = useRef<HTMLButtonElement>(null);
  useEffect(() => next.current?.focus(), []);
  let detail: ReactNode = "你可以在个人中心管理登录方式和应用。";
  if (error === "access_denied")
    detail = (
      <>
        新账户 {username && <bdi>@{username}</bdi>} 暂时无法访问此应用。
        请返回应用后换个账户登录，或联系应用管理员。
      </>
    );
  else if (failed) detail = "本次应用登录未完成。请返回原应用重新登录。";
  else if (appName) detail = consent ? "请确认授权后继续登录。" : "请继续完成应用登录。";
  return (
    <div className="auth-form">
      <Status title="账户已创建" warning={failed}>
        {target}
        {detail}
      </Status>
      <Button ref={next} className="submit-action" onClick={go}>
        {action}
      </Button>
      <a className="auth-link" href="/account/security">
        管理登录方式
      </a>
    </div>
  );
}
