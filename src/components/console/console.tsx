"use client";

import { useEffect, useState } from "react";
import { ApiIssue, api, useRestoreGuard } from "@/components/workspace";
import { AccessPage } from "./application-pages";
import { ApplicationList } from "./applications";
import { Audit } from "./audit";
import { AccountDetails, Directory } from "./directory";
import { ManagementGate } from "./gate";
import { Groups } from "./groups";
import type { Admin, Section } from "./model";
import { Deliveries } from "./operations";
import { Overview } from "./overview";
import { ActionProvider } from "./proof";
import { MCPPage } from "./token-setup";
import { TokenPage } from "./tokens";
import "./console.css";
import "./authority.css";
import "./tokens.css";

type Props = { page: Section; id?: string };
function PageContent({ page, id }: Props) {
  switch (page) {
    case "policies":
    case "sets":
    case "tests":
    case "settings":
    case "setup":
      return <AccessPage page={page} />;
    case "tokens":
      return <TokenPage id={id} />;
    case "mcp":
      return <MCPPage />;
    case "overview":
      return <Overview />;
    case "users":
      return id ? <AccountDetails id={id} /> : <Directory />;
    case "groups":
      return <Groups />;
    case "clients":
      return <ApplicationList clientId={id} />;
    case "audit":
      return <Audit />;
    case "deliveries":
      return <Deliveries />;
  }
}
export function Console({ page, id, admin, code }: { admin?: Admin; code: string } & Props) {
  const [actor, setActor] = useState(admin);
  const [status, update] = useState(code);
  const [verification, setVerification] = useState(admin?.verifiedAt);
  useRestoreGuard();
  useEffect(() => {
    if (!actor) return;
    let last = Date.now();
    let disposed = false;
    let timer: ReturnType<typeof setTimeout>;
    const end = (error?: unknown) => {
      if (disposed) return;
      setActor(undefined);
      update(error instanceof ApiIssue ? error.detail.code : "login_required");
    };
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(
        end,
        Math.max(0, Math.min(Date.parse(actor.expiresAt) - Date.now(), 30 * 60_000)),
      );
    };
    const guard = async () => {
      try {
        const info = await api<Admin>("admin/session");
        if (
          info.formContext !== actor.formContext ||
          info.userId !== actor.userId ||
          info.expiresAt !== actor.expiresAt
        )
          end();
        else if (!disposed) setVerification(info.verifiedAt);
      } catch (error) {
        end(error);
      }
    };
    const active = async (event: Event) => {
      if (!event.isTrusted || document.hidden || Date.now() - last < 60000) return;
      last = Date.now();
      try {
        await api("admin/session/activity", { method: "POST" });
        if (!disposed) reset();
      } catch (error) {
        end(error);
      }
    };
    const visible = () => {
      if (!document.hidden) void guard();
    };
    const poll = setInterval(guard, 60_000);
    reset();
    document.addEventListener("visibilitychange", visible);
    document.addEventListener("pointerdown", active);
    document.addEventListener("keydown", active);
    return () => {
      disposed = true;
      clearInterval(poll);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
      document.removeEventListener("pointerdown", active);
      document.removeEventListener("keydown", active);
    };
  }, [actor]);
  if (!actor)
    return (
      <ManagementGate
        code={status}
        unlocked={(session) => {
          setVerification(session.verifiedAt);
          setActor(session);
        }}
      />
    );
  return (
    <ActionProvider
      key={actor.formContext}
      admin={{ ...actor, verifiedAt: verification ?? null }}
      onVerified={setVerification}
      onLogout={() => {
        setActor(undefined);
        update("signed_out");
      }}
    >
      <PageContent page={page} id={id} />
    </ActionProvider>
  );
}
