import { headers } from "next/headers";
import { AuthForm } from "@/components/auth-form";
import { Expired, Unavailable } from "@/components/status";
import { allowedConnections } from "@/server/identity/connection-policy";
import { loginPreference } from "@/server/identity/portal-events";
import { type DisplayStep, describeStep } from "@/server/provider/presentation";
import { getRuntime } from "@/server/runtime";

export type Query = Promise<Record<string, string | string[] | undefined>>;

export async function AuthorizationPage({
  stage,
  searchParams,
  signup = false,
}: {
  stage: DisplayStep["stage"];
  searchParams: Query;
  signup?: boolean;
}) {
  const params = await searchParams;
  const { flow, mode, ...rest } = params;
  if (
    Object.keys(rest).length ||
    (mode !== undefined && (stage !== "login" || (mode !== "email" && mode !== "password")))
  )
    return <Expired />;
  const direct = stage === "login" && flow === undefined;
  const request = await headers();
  const last = signup ? undefined : loginPreference(request);
  try {
    const { server, settings } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Expired />;
    let step: DisplayStep | undefined;
    if (!direct) {
      if (typeof flow !== "string") return <Expired />;
      step = await describeStep(server, settings, request, flow);
      if (!step || step.stage !== stage) return <Expired />;
    }
    const connections =
      stage === "login"
        ? (await allowedConnections(server.db, settings, step?.clientId)).map(({ id, label }) => ({
            id,
            label,
          }))
        : [];
    return (
      <AuthForm
        key={`${step?.id ?? "direct"}/${stage}/${mode ?? "methods"}`}
        connections={connections}
        mail={!!settings.mailer}
        last={last}
        step={step}
        mode={mode}
      />
    );
  } catch {
    return <Unavailable />;
  }
}
