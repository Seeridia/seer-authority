import { AuthorizationPage, type Query } from "@/components/authorization-page";

export const metadata = { title: "登录或注册" };
export default function Page({ searchParams }: { searchParams: Query }) {
  return <AuthorizationPage stage="login" searchParams={searchParams} />;
}
