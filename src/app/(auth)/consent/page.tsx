import { AuthorizationPage, type Query } from "@/components/authorization-page";

export const metadata = { title: "确认授权" };
export default function Page({ searchParams }: { searchParams: Query }) {
  return <AuthorizationPage stage="consent" searchParams={searchParams} />;
}
