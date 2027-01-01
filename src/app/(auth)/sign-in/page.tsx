import { headers } from "next/headers";
import { AuthForm } from "@/components/auth-form";
import { AuthorizationPage, type Query } from "@/components/authorization-page";
import { Expired, Unavailable } from "@/components/status";
import { allowedConnections } from "@/server/identity/connection-policy";
import { describeStep } from "@/server/provider/presentation";
import { getRuntime } from "@/server/runtime";

export const metadata = { title: "登录" };
export default async function Page({ searchParams }: { searchParams: Query }) {
  const params = await searchParams;
  const { flow, failed } = params;
  if (failed === undefined) return <AuthorizationPage stage="login" searchParams={searchParams} />;
  if (Object.keys(params).length !== 2 || typeof flow !== "string" || typeof failed !== "string")
    return <Expired />;
  const request = await headers();
  try {
    const { server, settings } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Expired />;
    const step = await describeStep(server, settings, request, flow);
    if (step?.stage !== "login") return <Expired />;
    const connections = await allowedConnections(server.db, settings, step.clientId);
    const connection = connections.find(({ id }) => id === failed);
    if (!connection) return <Expired />;
    return (
      <AuthForm
        key={step.id}
        step={step}
        failedConnection={{ id: connection.id, label: connection.label }}
      />
    );
  } catch {
    return <Unavailable />;
  }
}
