import { headers } from "next/headers";
import { AuthForm } from "@/components/auth-form";
import { Expired, Unavailable } from "@/components/status";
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
  const { flow } = params;
  const direct = stage === "login" && Object.keys(params).length === 0;
  let mail = false;
  let github = false;
  const request = await headers();
  let step: DisplayStep | undefined;
  try {
    const { server, settings } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Expired />;
    mail = !!settings.mailer;
    github = !!settings.github;
    if (direct) return <AuthForm github={github} mail={mail} />;
    if (typeof flow !== "string" || Object.keys(params).length !== 1) return <Expired />;
    step = await describeStep(server, settings.secret, request, flow);
  } catch {
    return <Unavailable />;
  }
  if (!step || step.stage !== stage) return <Expired />;
  return <AuthForm github={github} mail={mail} step={step} />;
}
