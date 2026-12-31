import { ReturnLink } from "@/components/identity-ui";
import { Status } from "@/components/status";

export const metadata = { title: "关联链接已失效" };

export default function Page() {
  return (
    <>
      <Status title="关联链接已失效" warning>
        请在「登录与安全」中重新发起 GitHub 关联。
      </Status>
      <ReturnLink href="/account/security" label="返回登录与安全" />
    </>
  );
}
