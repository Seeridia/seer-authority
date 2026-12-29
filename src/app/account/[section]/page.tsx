import { headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { AccountPortal } from "@/components/portal/portal";
import { type Profile, type Section, sections } from "@/components/portal/sections";
import { loadSecurity } from "@/components/portal/security-page";
import { Unavailable } from "@/components/status";
import { WorkspacePreview } from "@/components/workspace-shell";
import { getRuntime } from "@/server/runtime";

export const metadata = { title: "个人中心" };

export default async function Page({
  params,
  searchParams,
}: {
  params: Promise<{ section: string }>;
  searchParams: Promise<{ edit?: string; tab?: string; welcome?: string }>;
}) {
  const { section } = await params;
  const { edit, tab, welcome: requested } = await searchParams;
  const active = section === "apps" && tab === "consents" ? "consents" : section;
  if (!Object.hasOwn(sections, active)) notFound();
  const { settings, server } = getRuntime();
  const h = await headers();
  if (h.get("host") !== new URL(settings.origin).host) notFound();
  const profile = await server.handle(
    new Request(`${settings.origin}/api/v1/me/profile`, {
      headers: {
        cookie: h.get("cookie") ?? "",
        "x-seer-private-ingress": h.get("x-seer-private-ingress") ?? "",
      },
    }),
  );
  if (profile.status === 401) redirect("/sign-in");
  if (!profile.ok) return <Unavailable />;
  const info = (await profile.json()) as Profile;
  // Limit onboarding to the initial GitHub verification window, even if
  // someone signs in with GitHub as their only credential much later.
  const welcome =
    requested === "1" &&
    active === "overview" &&
    info.recentGithub &&
    info.github &&
    !info.email &&
    !info.password &&
    !info.passkeys &&
    !info.mfa &&
    Date.now() - Date.parse(info.createdAt) < 300_000;
  const security = active === "security" ? await loadSecurity(h, edit === "check") : undefined;
  if (security === null) return <Unavailable />;
  const content = (
    <AccountPortal
      key={info.context}
      section={active as Section}
      welcome={welcome}
      profile={info}
      security={security}
      edit={edit}
    />
  );
  return process.env.NODE_ENV === "development" ? (
    <WorkspacePreview>{content}</WorkspacePreview>
  ) : (
    content
  );
}
