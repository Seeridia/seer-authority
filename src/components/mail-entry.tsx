import { headers } from "next/headers";
import { loginStep } from "@/server/identity/login";
import { getRuntime } from "@/server/runtime";
import type { Query } from "./authorization-page";
import { ReturnLink } from "./identity-ui";
import { MailRequest } from "./mail-request";
import { Expired, Status, Unavailable } from "./status";

export async function MailEntry({ searchParams }: { searchParams: Query }) {
  const request = await headers();
  const query = await searchParams;
  try {
    const { settings, server } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Expired />;
    const { flow, ...rest } = query;
    if (Object.keys(rest).length || (flow !== undefined && typeof flow !== "string"))
      return <Expired />;
    const bound =
      typeof flow === "string"
        ? await loginStep(server.db, { settings }, request, flow)
        : undefined;
    if (flow !== undefined && !bound) return <Expired />;
    if (settings.mailer) {
      const client = bound?.client;
      return (
        <MailRequest
          key={flow}
          flow={flow}
          app={
            client && {
              name: client.name,
              host: client.host,
              iconPixels: client.iconPixels,
            }
          }
        />
      );
    }
    return (
      <>
        <Status warning title="暂时无法重置密码">
          邮件服务尚未启用，请联系管理员。
        </Status>
        <ReturnLink href={flow ? `/sign-in?flow=${flow}` : "/sign-in"} />
      </>
    );
  } catch {
    return <Unavailable />;
  }
}
