import type { Query } from "@/components/authorization-page";
import { FactorSettings } from "@/components/factor-settings";
import { flowId } from "@/server/provider/browser-step";

export const metadata = { title: "找回验证器" };

export default async function Page({ searchParams }: { searchParams: Query }) {
  const query = await searchParams;
  // The only return destinations are first-party factor screens. Each screen
  // re-opens its own cookie-bound challenge and checks the original deadline.
  let returnTo: string | undefined;
  if (Object.keys(query).length === 1) {
    const ticket = flowId.safeParse(query.ticket);
    const flow = flowId.safeParse(query.flow);
    if (ticket.success) returnTo = `/sign-in/factor?ticket=${ticket.data}`;
    else if (flow.success) returnTo = `/challenge?flow=${flow.data}`;
  }
  return <FactorSettings mode="recover" returnTo={returnTo} />;
}
