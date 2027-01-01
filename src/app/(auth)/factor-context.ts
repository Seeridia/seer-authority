import { headers } from "next/headers";
import { loginStep, pendingFactor } from "@/server/identity/login";
import type { DisplayStep } from "@/server/provider/presentation";
import { getRuntime } from "@/server/runtime";

// Both the challenge and recovery pages must resolve the same browser-bound
// ticket. Only presentation fields and the original deadlines leave the server.
export async function factorContext(ticket: string) {
  const h = await headers();
  const { server, settings } = getRuntime();
  if (h.get("host") !== new URL(settings.origin).host) return;
  const proof = await pendingFactor({ db: server.db, settings }, h, ticket);
  if (!proof) return;
  const flow = proof.data.flow;
  let step: DisplayStep | undefined;
  if (flow) {
    const bound = await loginStep(server.db, { settings }, h, flow);
    if (!bound) return;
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
  return {
    step,
    challenge: {
      id: ticket,
      linkTicket: proof.data.linkTicket,
      expiresAt: Math.min(step?.expiresAt ?? Infinity, proof.expiresAt.getTime()),
    },
  };
}
