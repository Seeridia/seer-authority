import { AuthForm } from "@/components/auth-form";
import type { Query } from "@/components/authorization-page";
import { Expired, Unavailable } from "@/components/status";
import { factorContext } from "../../factor-context";

export const metadata = { title: "验证身份" };
export default async function Page({ searchParams }: { searchParams: Query }) {
  const query = await searchParams;
  const ticket = query.ticket;
  if (typeof ticket !== "string" || Object.keys(query).length !== 1) return <Expired />;
  try {
    const context = await factorContext(ticket);
    return context ? <AuthForm key={ticket} {...context} /> : <Expired />;
  } catch {
    return <Unavailable />;
  }
}
