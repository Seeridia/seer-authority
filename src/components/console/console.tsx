"use client";

import { useCallback, useState } from "react";
import { ResourceAccessLost, useRestoreGuard } from "@/components/workspace";
import { AccessPage } from "./application-pages";
import { ApplicationList } from "./applications";
import { Audit } from "./audit";
import { AccountDetails, Directory } from "./directory";
import { ManagementGate, SessionRetry } from "./gate";
import { Groups } from "./groups";
import type { Admin, Section } from "./model";
import { Deliveries } from "./operations";
import { Overview } from "./overview";
import { PolicyWorkspace } from "./policy-workspace";
import { ActionProvider } from "./proof";
import { SettingsPage } from "./settings";
import { MCPPage } from "./token-setup";
import { TokenPage } from "./tokens";
import { useAdminSession } from "./use-admin-session";
import "./console.css";
import "./authority.css";
import "./tokens.css";

type Props = { page: Section; id?: string };
function PageContent({ page, id }: Props) {
  switch (page) {
    case "settings":
      return <SettingsPage />;
    case "policies":
    case "sets":
    case "tests":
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
function ActiveConsole({
  page,
  id,
  actor,
  end,
}: Props & { actor: Admin; end: (reason: string) => void }) {
  const session = useAdminSession(actor, end);
  const content = session.interrupted ? (
    <SessionRetry busy={session.retrying} retry={() => session.check(true)} />
  ) : (
    <ActionProvider
      admin={{ ...actor, verifiedAt: session.verifiedAt }}
      onRecheck={session.check}
      onEnd={end}
    >
      <ResourceAccessLost value={end}>
        <PageContent page={page} id={id} />
      </ResourceAccessLost>
    </ActionProvider>
  );
  return page === "policies" || page === "sets" || (page === "clients" && id) ? (
    <PolicyWorkspace>{content}</PolicyWorkspace>
  ) : (
    content
  );
}

export function Console({ page, id, admin, code }: { admin?: Admin; code: string } & Props) {
  const [actor, setActor] = useState(admin);
  const [status, update] = useState(code);
  useRestoreGuard();
  const end = useCallback((reason: string) => {
    setActor(undefined);
    update(reason);
  }, []);
  if (!actor) {
    if (status === "unavailable" || status === "admin_session_changed")
      return (
        <SessionRetry
          changed={status === "admin_session_changed"}
          retry={() => location.reload()}
        />
      );
    return <ManagementGate code={status} unlocked={setActor} />;
  }
  return (
    <ActiveConsole
      key={`${actor.formContext}.${page}.${id}`}
      actor={actor}
      page={page}
      id={id}
      end={end}
    />
  );
}
