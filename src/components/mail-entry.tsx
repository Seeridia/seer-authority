import { headers } from "next/headers";
import { loginStep } from "@/server/identity/login";
import { getRuntime } from "@/server/runtime";
import type { Query } from "./authorization-page";
import { ReturnLink } from "./identity-ui";
import { MailRequest } from "./mail-request";
import { Expired, Status, Unavailable } from "./status";

export async function MailEntry({
  purpose,
  searchParams,
}: {
  purpose: "sign-up" | "forgot-password";
  searchParams: Query;
}) {
  const request = await headers();
  const query = await searchParams;
  try {
    const { settings, server } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Expired />;
    const { flow } = query;
    if (
      Object.keys(query).length &&
      (typeof flow !== "string" ||
        Object.keys(query).length !== 1 ||
        !(await loginStep(server.db, { settings }, request, flow)))
    )
      return <Expired />;
    if (settings.mailer || (purpose === "sign-up" && settings.github))
      return (
        <MailRequest
          purpose={purpose}
          mail={!!settings.mailer}
          github={!!settings.github}
          flow={typeof flow === "string" ? flow : undefined}
        />
      );
    return (
      <>
        <Status warning title={purpose === "sign-up" ? "暂未开放注册" : "暂时无法重置密码"}>
          邮件服务尚未启用，请联系管理员。
        </Status>
        <ReturnLink href={flow ? `/sign-in?flow=${flow}` : "/sign-in"} />
      </>
    );
  } catch {
    return <Unavailable />;
  }
}
