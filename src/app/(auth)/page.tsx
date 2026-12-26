import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { Unavailable } from "@/components/status";
import { getRuntime } from "@/server/runtime";

export default async function Home() {
  const request = await headers();
  let destination = "/sign-in";
  try {
    const { server, settings } = getRuntime();
    if (request.get("host") !== new URL(settings.origin).host) return <Unavailable />;
    const session = await server.auth.api.getSession({ headers: request });
    if (session) destination = `/account/${settings.portal}`;
  } catch {
    return <Unavailable />;
  }
  redirect(destination);
}
