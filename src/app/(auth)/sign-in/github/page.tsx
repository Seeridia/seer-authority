import type { Query } from "@/components/authorization-page";
import { GithubEnrollment } from "@/components/github-enrollment";
import { ReturnLink } from "@/components/identity-ui";
import { Expired, Status, Unavailable } from "@/components/status";
import { flowId } from "@/server/provider/browser-step";
import { getRuntime } from "@/server/runtime";
export const metadata = { title: "GitHub 登录" };
export default async function Page({ searchParams }: { searchParams: Query }) {
  const params = await searchParams;
  const { result, ticket } = params;
  if (result === "unlinked" || result === "check") {
    if (
      typeof ticket !== "string" ||
      !flowId.safeParse(ticket).success ||
      Object.keys(params).length !== 2
    )
      return <Expired />;
    try {
      const { settings } = getRuntime();
      return <GithubEnrollment key={ticket} ticket={ticket} mail={!!settings.mailer} />;
    } catch {
      return <Unavailable />;
    }
  }
  if (result === "verify")
    return (
      <>
        <Status title="请查看 SEER 账户邮箱">
          请在 5 分钟内用当前浏览器打开邮件中的链接，确认关联 GitHub。
        </Status>
        <ReturnLink href="/account/security" label="返回登录与安全" />
      </>
    );
  return (
    <>
      <Status
        title={result === "cancel" ? "已取消 GitHub 授权" : "GitHub 授权未完成"}
        warning={result !== "cancel"}
      >
        你可以重试或换一种登录方式。要继续访问应用，请回到原应用重新登录。
      </Status>
      <ReturnLink />
    </>
  );
}
