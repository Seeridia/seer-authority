import { headers } from "next/headers";
import { RequestContext } from "@/components/auth-fields";
import type { Query } from "@/components/authorization-page";
import { FactorSettings } from "@/components/factor-settings";
import { Unavailable } from "@/components/status";
import { flowId } from "@/server/provider/browser-step";
import { describeStep } from "@/server/provider/presentation";
import { getRuntime } from "@/server/runtime";
import { factorContext } from "../factor-context";

export const metadata = { title: "找回验证器" };

async function recoveryContext(query: Awaited<Query>) {
  if (Object.keys(query).length !== 1) return;
  const ticket = flowId.safeParse(query.ticket);
  if (ticket.success) {
    const context = await factorContext(ticket.data);
    if (context) return { step: context.step, returnTo: `/sign-in/factor?ticket=${ticket.data}` };
    return;
  }
  const flow = flowId.safeParse(query.flow);
  if (!flow.success) return;
  const request = await headers();
  const { server, settings } = getRuntime();
  if (request.get("host") !== new URL(settings.origin).host) return;
  const step = await describeStep(server, settings, request, flow.data);
  if (step?.stage === "totp") return { step, returnTo: `/challenge?flow=${step.id}` };
}

export default async function Page({ searchParams }: { searchParams: Query }) {
  const query = await searchParams;
  try {
    const context = await recoveryContext(query);
    const step = context?.step;
    return (
      <>
        {step && (
          <RequestContext app={{ name: step.name, host: step.host, iconPixels: step.iconPixels }} />
        )}
        <FactorSettings key={context?.returnTo} mode="recover" returnTo={context?.returnTo} />
      </>
    );
  } catch {
    return <Unavailable />;
  }
}
