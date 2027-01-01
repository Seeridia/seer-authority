import { headers } from "next/headers";
import { notFound } from "next/navigation";
import { AccountLinks } from "@/components/account-link";
import { Console } from "@/components/console/console";
import { type Admin, nav, type Section } from "@/components/console/model";
import { WorkspacePreview } from "@/components/workspace-preview";
import { getRuntime } from "@/server/runtime";

export const metadata = { title: "管理控制台" };
export default async function Page({ params }: { params: Promise<{ section?: string[] }> }) {
  const h = await headers();
  const { settings, server } = getRuntime();
  if (h.get("host") !== new URL(settings.origin).host || !server.privateRequest(h)) notFound();
  const path = (await params).section ?? [];
  const [section = "overview", id] = path;
  if (
    !Object.hasOwn(nav, section) ||
    path.length > 2 ||
    (id &&
      (!/^[\w-]{1,128}$/.test(id) ||
        (section !== "clients" && section !== "users" && section !== "tokens")))
  )
    notFound();
  const check = await server.handle(
    new Request(`${settings.origin}/api/v1/admin/session`, {
      headers: {
        cookie: h.get("cookie") ?? "",
        "x-seer-private-ingress": h.get("x-seer-private-ingress") ?? "",
      },
    }),
  );
  const initial = check.ok ? ((await check.json()) as Admin) : undefined;
  const code = check.ok ? "" : (await check.json()).code;
  const content = (
    <AccountLinks origin={settings.origin}>
      <Console page={section as Section} id={id} admin={initial} code={code} />
    </AccountLinks>
  );
  return process.env.NODE_ENV === "development" ? (
    <WorkspacePreview>{content}</WorkspacePreview>
  ) : (
    content
  );
}
