"use client";

import { ArrowUpRight, ChevronRight, LayoutGrid, ShieldCheck } from "lucide-react";
import { type FormEvent, useEffect, useState } from "react";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import {
  ApiIssue,
  api,
  explain,
  Loading,
  Nothing,
  Notice,
  useResource,
} from "@/components/workspace";
import {
  Detail,
  fullTime,
  Note,
  PageHeader,
  Panel,
  StatusBadge,
  shortTime,
  Task,
  TaskActions,
  Tile,
} from "./common";
import type { Client, Consent } from "./sections";

const scopes: Record<string, string> = {
  openid: "账户标识",
  profile: "基本资料",
  email: "邮箱",
  groups: "用户组",
};
function scopeNames(grant: Consent) {
  return grant.scopes.map((scope) => scopes[scope] ?? scope).join("、");
}

function AppIcon({ app }: { app?: Client }) {
  return app?.requiresMfa ? (
    <Tile>
      <ShieldCheck />
    </Tile>
  ) : (
    <Tile tone="neutral">
      <LayoutGrid />
    </Tile>
  );
}

function description(app: Client) {
  const host = new URL(app.entry).host;
  return app.environment === "production" ? host : `${host} · ${app.environment}`;
}

export function AppShortcuts() {
  const apps = useResource<{ items: Client[] }>("me/apps");
  return (
    <Panel
      className="ac-shortcuts"
      title="常用应用"
      action={
        <a className="ac-link" href="/account/apps">
          <span className="ac-desktop">所有应用</span>
          <span className="ac-mobile">查看全部</span>
        </a>
      }
    >
      {!apps.data ? (
        <Loading {...apps} />
      ) : !apps.data.items.length ? (
        <Nothing title="暂无可直接打开的应用" />
      ) : (
        <div className="ac-app-grid">
          {apps.data.items.slice(0, 2).map((app) => (
            <a key={app.id} href={app.entry} rel="noreferrer">
              <AppIcon app={app} />
              <Detail
                title={<bdi>{app.name}</bdi>}
                detail={<span className="ac-desktop">{description(app)}</span>}
              />
              <ArrowUpRight aria-hidden="true" />
            </a>
          ))}
        </div>
      )}
    </Panel>
  );
}

function GrantDialog({
  grant,
  app,
  close,
  refresh,
}: {
  grant?: Consent;
  app?: Client;
  close: () => void;
  refresh: (notice?: string) => void;
}) {
  const [key, setKey] = useState("");
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  async function revoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!grant || !key || busy || stale) return;
    setBusy(true);
    setIssue("");
    try {
      await api(`me/consents/${encodeURIComponent(grant.clientId)}`, {
        method: "DELETE",
        key,
        version: grant.version,
      });
      refresh(`已撤销 ${grant.name} 的授权。应用本地退出尚未确认。`);
    } catch (error) {
      setIssue(explain(error));
      setStale(
        error instanceof ApiIssue &&
          ([0, 404, 409, 412].includes(error.status) || error.status >= 500),
      );
      setBusy(false);
    }
  }
  if (key && grant)
    return (
      <Task
        title={`撤销 ${grant.name} 的授权？`}
        close={close}
        busy={busy}
        description="新的访问会被拒绝。下次访问时需要重新授权，其他应用不受影响。"
      >
        <form onSubmit={revoke} method="post">
          {issue && <Notice danger message={issue} />}
          {stale ? (
            <Button variant="outline" type="button" onClick={() => refresh()}>
              重新加载授权
            </Button>
          ) : (
            <TaskActions busy={busy} label="确认撤销" cancel={close} destructive />
          )}
        </form>
      </Task>
    );
  return (
    <Task
      title={grant?.name ?? app?.name}
      close={close}
      description={
        grant
          ? "你已同意此应用访问以下账户资料。"
          : "此应用目前没有可撤销的授权。首次访问时，请核对应用申请的权限。"
      }
    >
      <dl className="ac-properties">
        {(grant?.host || app) && (
          <div>
            <dt>应用域名</dt>
            <dd>
              <bdi>{grant?.host || (app && new URL(app.entry).host)}</bdi>
            </dd>
          </div>
        )}
        {grant && (
          <>
            <div>
              <dt>共享资料</dt>
              <dd>{scopeNames(grant)}</dd>
            </div>
            <div>
              <dt>最近授权</dt>
              <dd>{fullTime(grant.updatedAt)}</dd>
            </div>
          </>
        )}
      </dl>
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
        {grant && (
          <Button variant="destructive" onClick={() => setKey(crypto.randomUUID())}>
            撤销授权
          </Button>
        )}
      </DialogFooter>
    </Task>
  );
}

export function Applications({
  consents: initial,
  changing,
}: {
  consents: boolean;
  changing: boolean;
}) {
  const [consents, setConsents] = useState(initial);
  const tab = consents ? "consents" : "apps";
  useEffect(() => {
    function restore() {
      const url = new URL(location.href);
      setConsents(
        url.pathname === "/account/consents" || url.searchParams.get("tab") === "consents",
      );
    }
    window.addEventListener("popstate", restore);
    return () => window.removeEventListener("popstate", restore);
  }, []);
  const apps = useResource<{ items: Client[] }>("me/apps");
  const grants = useResource<{ items: Consent[] }>("me/consents");
  const [selected, setSelected] = useState<string>();
  const [message, setMessage] = useState("");
  const client = (id: string) => apps.data?.items.find((app) => app.id === id);
  const activeGrant = grants.data?.items.find((grant) => grant.clientId === selected);
  const activeApp = selected ? client(selected) : undefined;
  const permissions = (
    <Panel className="ac-grants" title="已授权的应用">
      {!grants.data ? (
        <Loading {...grants} />
      ) : !grants.data.items.length ? (
        <Nothing title="没有已授权的应用" hint="授权过的应用会显示在这里。" />
      ) : (
        <div>
          {grants.data.items.map((grant) => {
            const app = client(grant.clientId);
            return (
              <button
                key={grant.clientId}
                type="button"
                className="ac-grant"
                onClick={() => setSelected(grant.clientId)}
                aria-label={`管理授权 · ${grant.name}`}
              >
                <AppIcon app={app} />
                <Detail
                  title={<bdi>{grant.name}</bdi>}
                  detail={
                    <>
                      <span className="ac-desktop">
                        <bdi>{app ? description(app) : grant.host || "站内登录"}</bdi>
                      </span>
                      <time className="ac-mobile" dateTime={grant.updatedAt}>
                        {shortTime(grant.updatedAt)}
                      </time>
                    </>
                  }
                />
                <span className="ac-desktop">{scopeNames(grant)}</span>
                <time className="ac-desktop" dateTime={grant.updatedAt}>
                  {shortTime(grant.updatedAt)}
                </time>
                <span className="ac-mobile">
                  <StatusBadge>已授权</StatusBadge>
                </span>
                <span className="ac-link">
                  <ChevronRight aria-hidden="true" />
                  <span className="ac-desktop">管理授权</span>
                </span>
              </button>
            );
          })}
        </div>
      )}
    </Panel>
  );
  return (
    <Tabs
      className="ac-apps"
      value={tab}
      onValueChange={(value) => {
        const next = value === "consents";
        if (next === consents) return;
        history.pushState(null, "", next ? "/account/consents" : "/account/apps");
        setConsents(next);
      }}
    >
      <PageHeader title="应用" description="打开常用服务，或查看这些服务可以读取的账户资料。" />
      <TabsList aria-label="应用视图">
        <TabsTrigger value="apps">全部应用</TabsTrigger>
        <TabsTrigger value="consents">授权管理</TabsTrigger>
      </TabsList>
      {changing && <Notice message="新邮箱待确认，当前已暂停新的应用授权。" />}
      {message && <Notice message={message} />}
      <TabsContent key={tab} value={tab} className="ac-stack">
        {!consents && (
          <>
            {!apps.data ? (
              <Loading {...apps} />
            ) : !apps.data.items.length ? (
              <Nothing title="暂无可直接打开的应用" hint="部分应用需要从其网站发起登录。" />
            ) : (
              <div className="ac-app-grid">
                {apps.data.items.map((app) => (
                  <Panel className="ac-app" key={app.id}>
                    <a className="ac-app-launch" href={app.entry} rel="noreferrer">
                      <AppIcon app={app} />
                      <Detail title={<bdi>{app.name}</bdi>} detail={description(app)} />
                      <span className="ac-open">
                        <ArrowUpRight aria-hidden="true" />
                        <span className="ac-desktop">打开应用</span>
                      </span>
                    </a>
                    <div className="ac-app-access ac-desktop">
                      <ShieldCheck aria-hidden="true" />
                      <span>
                        {[app.private && "私有网络", app.requiresMfa && "需要双重验证"]
                          .filter(Boolean)
                          .join(" · ") || "普通登录"}
                      </span>
                      <Button
                        variant="link"
                        size="sm"
                        disabled={!grants.data}
                        onClick={() => setSelected(app.id)}
                      >
                        查看权限
                      </Button>
                    </div>
                  </Panel>
                ))}
              </div>
            )}
            <h2 className="ac-mobile">已授权的应用</h2>
          </>
        )}
        {permissions}
      </TabsContent>
      <Note icon={ShieldCheck}>部分应用只提供站内入口。撤销授权后，下次访问需要重新确认。</Note>
      {selected && (activeApp || activeGrant) && (
        <GrantDialog
          grant={activeGrant}
          app={activeApp}
          close={() => setSelected(undefined)}
          refresh={(notice) => {
            setSelected(undefined);
            setMessage(notice ?? "");
            grants.retry();
          }}
        />
      )}
    </Tabs>
  );
}
