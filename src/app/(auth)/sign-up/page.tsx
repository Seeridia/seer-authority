import type { Query } from "@/components/authorization-page";
import { MailEntry } from "@/components/mail-entry";
export const metadata = { title: "创建账户" };
export default function Page({ searchParams }: { searchParams: Query }) {
  return <MailEntry purpose="sign-up" searchParams={searchParams} />;
}
