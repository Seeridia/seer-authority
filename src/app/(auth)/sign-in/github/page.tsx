import type { Query } from "@/components/authorization-page";
import { ReturnLink } from "@/components/identity-ui";
import { Status } from "@/components/status";

export const metadata = { title: "GitHub 登录" };

export default async function Page({ searchParams }: { searchParams: Query }) {
  const { result } = await searchParams;
  const cancelled = result === "cancel";
  return (
    <>
      <Status title={cancelled ? "已取消 GitHub 授权" : "GitHub 授权未完成"} warning={!cancelled}>
        请重新发起登录。已有 SEER 账户？请先选择「关联已有账号」，再授权 GitHub。
      </Status>
      <ReturnLink />
    </>
  );
}
