import { AuthorizationPage, type Query } from "@/components/authorization-page";

export const metadata = { title: "验证身份" };
export default function Page({ searchParams }: { searchParams: Query }) {
  return <AuthorizationPage stage="totp" searchParams={searchParams} />;
}
