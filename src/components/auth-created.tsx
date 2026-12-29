"use client";
import { ChevronRight, CircleCheck, PanelsTopLeft } from "lucide-react";
import { Status } from "./status";
import { Button } from "./ui/button";

export function CreatedAccount({
  destination,
  appName,
}: {
  destination: string;
  appName?: string;
}) {
  // The provider has already checked the callback and the access policy.
  // An application session is confirmed only on the application's side.
  const url = new URL(destination, window.location.origin);
  const denied = url.searchParams.has("error");
  const consent = url.origin === window.location.origin && url.pathname === "/consent";
  const go = () => window.location.replace(destination);
  const action = appName ? (denied ? `返回 ${appName}` : `继续访问 ${appName}`) : "进入个人中心";
  return (
    <div className="auth-form">
      <Status title="账户已创建">
        {denied
          ? "当前账户无法访问此应用。你可以切换账户，或联系应用管理员。"
          : appName && consent
            ? `你可以访问 ${appName}，请先确认授权。其他应用可能需要管理员开通。`
            : "你可以在个人中心管理登录方式和应用。"}
      </Status>
      {appName && (
        <button className="auth-help-row" type="button" onClick={go}>
          <span className="grant-tile">
            <PanelsTopLeft size={18} aria-hidden="true" />
          </span>
          <span className="account-row-content">
            <bdi>{appName}</bdi>
            <small>{denied ? "当前账户无法访问" : consent ? "待确认授权" : "继续验证"}</small>
          </span>
          {consent && <CircleCheck size={18} className="text-success" aria-hidden="true" />}
          <ChevronRight size={16} aria-hidden="true" />
        </button>
      )}
      <Button className="submit-action" onClick={go}>
        {action}
      </Button>
      <a className="auth-link" href="/account/security">
        管理登录方式
      </a>
    </div>
  );
}
