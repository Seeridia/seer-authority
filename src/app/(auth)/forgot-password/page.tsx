import type { Query } from "@/components/authorization-page";
import { MailEntry } from "@/components/mail-entry";
export const metadata = { title: "忘记密码" };
export default function Page({ searchParams }: { searchParams: Query }) {
  return <MailEntry purpose="forgot-password" searchParams={searchParams} />;
}
