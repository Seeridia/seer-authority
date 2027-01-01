import type { Query } from "@/components/authorization-page";
import { ConnectionFlow } from "@/components/connection-flow";
import { ReturnLink } from "@/components/identity-ui";
import { Status } from "@/components/status";
import { flowId } from "@/server/provider/browser-step";

export const metadata = { title: "管理登录方式" };

export default async function Page({ searchParams }: { searchParams: Query }) {
  const params = await searchParams;
  const { ticket, result } = params;
  if (
    Object.keys(params).length === 1 &&
    typeof ticket === "string" &&
    flowId.safeParse(ticket).success
  )
    return <ConnectionFlow key={ticket} ticket={ticket} />;

  const cancelled = result === "cancel";
  const occupied = result === "occupied";
  const unavailable = result === "unavailable";
  return (
    <>
      <Status
        title={
          cancelled
            ? "已取消授权"
            : occupied
              ? "平台账号已被关联"
              : unavailable
                ? "暂时无法确认操作结果"
                : "授权请求已失效"
        }
        warning={!cancelled}
      >
        {unavailable
          ? "请稍后在「登录与安全」查看关联状态。如果没有生效，请重新发起操作。"
          : occupied
            ? "这个平台账号已关联其他 SEER 账户。请换一个账号，或先在原账户中解除关联。"
            : "如需继续，请从登录页或「登录与安全」重新发起操作。"}
      </Status>
      <ReturnLink href="/account/security" label="返回登录与安全" />
      <ReturnLink />
    </>
  );
}
