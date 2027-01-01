import { AuthorizationPage, type Query } from "@/components/authorization-page";
export const metadata = { title: "SEER 账户" };
export default function Page({ searchParams }: { searchParams: Query }) {
  return <AuthorizationPage stage="login" signup searchParams={searchParams} />;
}
