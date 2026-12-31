import { headers } from "next/headers";
import { AuthForm } from "@/components/auth-form";
import type { Query } from "@/components/authorization-page";
import { Expired, Unavailable } from "@/components/status";
import { loginStep, pendingFactor } from "@/server/identity/login";
import type { DisplayStep } from "@/server/provider/presentation";
import { getRuntime } from "@/server/runtime";

export const metadata = { title: "验证身份" };
export default async function Page({ searchParams }: { searchParams: Query }) {
  const query = await searchParams;
  const ticket = query.ticket;
  if (typeof ticket !== "string" || Object.keys(query).length !== 1) return <Expired />;
  const h = await headers();
  try {
    const { server, settings } = getRuntime();
    if (h.get("host") !== new URL(settings.origin).host) return <Expired />;
    const proof = await pendingFactor({ db: server.db, settings }, h, ticket);
    if (!proof) return <Expired />;
    const flow = proof.data.flow;
    let step: DisplayStep | undefined;
    if (flow) {
      const bound = await loginStep(server.db, { settings }, h, flow);
      if (!bound) return <Expired />;
      step = {
        stage: "totp",
        id: flow,
        clientId: bound.clientId,
        name: bound.client.name,
        host: bound.client.host,
        iconPixels: bound.client.iconPixels,
        shared: [],
        scopes: [],
        identity: undefined,
        choose: false,
        method: undefined,
        expiresAt: bound.step.expiresAt.getTime(),
      };
    }
    return (
      <AuthForm
        step={step}
        challenge={{
          id: ticket,
          linkTicket: proof.data.linkTicket,
          expiresAt: Math.min(step?.expiresAt ?? Infinity, proof.expiresAt.getTime()),
        }}
      />
    );
  } catch {
    return <Unavailable />;
  }
}
