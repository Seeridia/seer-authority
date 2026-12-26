import { CircleAlert, ShieldCheck } from "lucide-react";
import type { ReactNode } from "react";
import { ReturnLink } from "@/components/identity-ui";

export function Status({
  title,
  children,
  warning = false,
}: {
  title: string;
  children: ReactNode;
  warning?: boolean;
}) {
  const Icon = warning ? CircleAlert : ShieldCheck;
  return (
    <header className="auth-heading">
      <span className="step-icon" data-warning={warning || undefined}>
        <Icon aria-hidden="true" />
      </span>
      <h1>{title}</h1>
      <div className="step-description">{children}</div>
    </header>
  );
}

export function Unavailable() {
  return (
    <>
      <Status warning title="暂时无法连接身份中心">
        请检查网络后重试。如果从其他应用进入，请回到原应用重新发起登录。
      </Status>
      <ReturnLink href="/sign-in" label="重新登录" />
    </>
  );
}
export function Expired() {
  return (
    <>
      <Status warning title="登录请求已失效">
        请回到原应用重新登录，并在同一浏览器中完成验证。
      </Status>
      <ReturnLink label="登录个人中心" />
    </>
  );
}
