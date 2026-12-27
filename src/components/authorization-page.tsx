import { headers } from "next/headers";
import { AuthForm } from "@/components/auth-form";
import { Expired, Unavailable } from "@/components/status";
import { loginPreference } from "@/server/identity/portal-events";
import { type DisplayStep, describeStep } from "@/server/provider/presentation";
import { getRuntime } from "@/server/runtime";

export type Query = Promise<Record<string, string | string[] | undefined>>;

export async function AuthorizationPage({
  stage,
  searchParams,
}: {
  stage: DisplayStep["stage"];
  searchParams: Query;
}) {
  const params = await searchParams;
  const { flow, mode, ...rest } = params;
  if (
    Object.keys(rest).length ||
    (mode !== undefined && (stage !== "login" || (mode !== "email" && mode !== "password")))
  )
    return <Expired />;
  const direct = stage === "login" && flow === undefined;
  let mail = false;
  let github = false;
  const request = await headers();
  const last = loginPreference(request);
  let step: DisplayStep | undefined;
  try {
    const { server, settings } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Expired />;
    mail = !!settings.mailer;
    github = !!settings.github;
    if (direct) return <AuthForm github={github} mail={mail} last={last} mode={mode} />;
    if (typeof flow !== "string") return <Expired />;
    step = await describeStep(server, settings.secret, request, flow);
  } catch {
    return <Unavailable />;
  }
  if (!step || step.stage !== stage) return <Expired />;
  return <AuthForm key={step.id} github={github} mail={mail} last={last} step={step} mode={mode} />;
}
