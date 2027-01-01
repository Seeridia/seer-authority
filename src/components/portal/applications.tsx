"use client";

import { Star } from "lucide-react";
import { type FormEvent, useEffect, useLayoutEffect, useRef, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty";
import { Input } from "@/components/ui/input";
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
  AccountRows,
  AppPlaceholders,
  fullTime,
  Icon,
  More,
  Panel,
  Row,
  shortTime,
  Task,
  TaskActions,
  Tile,
} from "./common";
import { LogoutNotices } from "./logout-notices";
import type { Client, Consent, Profile } from "./sections";

const scopes: Record<string, string> = {
  openid: "账户标识",
  profile: "名称和头像",
  email: "邮箱",
  groups: "权限组",
};
function scopeNames(grant: Consent) {
  return grant.scopes.map((scope) => scopes[scope] ?? scope).join("、");
}

export function AppIcon({
  application,
  large = false,
}: {
  application: string | null;
  large?: boolean;
}) {
  const name = application?.startsWith("blog")
    ? "book"
    : application?.includes("analytics")
      ? "chart"
      : "grid";
  return <Icon name={large ? name : `${name}-row`} />;
}

function GrantDialog({
  grant,
  close,
  refresh,
}: {
  grant: Consent;
  close: () => void;
  refresh: (notice?: string) => void;
}) {
  const [key, setKey] = useState("");
  const [returning, setReturning] = useState(false);
  const action = useRef<HTMLButtonElement>(null);
  const [issue, setIssue] = useState("");
  const [busy, setBusy] = useState(false);
  const [stale, setStale] = useState(false);
  function backToDetails() {
    setReturning(true);
    setKey("");
    if (!stale) setIssue("");
  }
  async function revoke(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!key || busy || stale) return;
    setBusy(true);
    setIssue("");
    try {
      await api(`me/consents/${encodeURIComponent(grant.clientId)}`, {
        method: "DELETE",
        key,
        version: grant.version,
      });
      refresh(`已撤回 ${grant.name} 的授权。下次需要读取你的资料时，应用会再次询问。`);
    } catch (error) {
      setIssue(explain(error));
      setStale(
        error instanceof ApiIssue &&
          ([0, 404, 409, 412].includes(error.status) || error.status >= 500),
      );
      setBusy(false);
    }
  }
  if (key)
    return (
      <Task
        key="confirm"
        icon="unlink-dialog"
        title={`撤回 ${grant.name} 的授权？`}
        close={backToDetails}
        busy={busy}
        description={`撤回后，${grant.name} 在所有设备上都无法再从 SEER 读取你的${scopeNames(grant)}。应用内可能仍保持登录。已发表的内容不会删除，其他应用不受影响。`}
      >
        <form onSubmit={revoke} method="post">
          {issue && <Notice danger message={issue} />}
          {stale ? (
            <Button variant="outline" type="button" onClick={() => refresh()}>
              重新加载授权
            </Button>
          ) : (
            <TaskActions busy={busy} label="确认撤回" cancel={backToDetails} destructive />
          )}
        </form>
      </Task>
    );
  return (
    <Task
      title={grant.name}
      initialFocus={returning ? action : undefined}
      close={close}
      description="你已允许此应用读取以下资料。再次授权时，仍需满足应用的访问条件。"
    >
      <dl className="ac-properties">
        {grant.host && (
          <div>
            <dt>应用域名</dt>
            <dd>
              <bdi>{grant.host}</bdi>
            </dd>
          </div>
        )}
        <div>
          <dt>共享资料</dt>
          <dd>{scopeNames(grant)}</dd>
        </div>
        <div>
          <dt>最近授权</dt>
          <dd>{fullTime(grant.updatedAt)}</dd>
        </div>
      </dl>
      {stale && <Notice danger message={issue} />}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
        {stale ? (
          <Button ref={action} variant="outline" onClick={() => refresh()}>
            重新加载授权
          </Button>
        ) : (
          <Button ref={action} variant="destructive" onClick={() => setKey(crypto.randomUUID())}>
            撤回授权
          </Button>
        )}
      </DialogFooter>
    </Task>
  );
}

export function Consents() {
  const resource = useResource<{ items: Consent[] }>("me/consents");
  const [selected, select] = useState<Consent>();
  const [notice, setNotice] = useState("");
  return (
    <>
      {notice && (
        <>
          <Notice message={notice} />
          <LogoutNotices />
        </>
      )}
      <div className="ac-columns ac-consents">
        <Panel title="已授权的应用">
          <Loading {...resource} skeleton={<AccountRows count={3} badge />}>
            {resource.data &&
              !resource.refreshing &&
              !resource.error &&
              (!resource.data.items.length ? (
                <Nothing
                  title="没有已授权的应用"
                  hint="允许应用读取资料后，你可以在这里查看或撤回授权。"
                />
              ) : (
                <div className="ac-rows">
                  {resource.data.items.map((grant) => (
                    <div key={grant.version} className="ac-grant">
                      <Row
                        label={`管理授权 ${grant.name}`}
                        icon={<AppIcon application={grant.application} />}
                        title={grant.name}
                        detail={scopeNames(grant)}
                        trailing={<span className="ac-link">查看详情</span>}
                        onClick={() => {
                          setNotice("");
                          select(grant);
                        }}
                      />
                    </div>
                  ))}
                </div>
              ))}
          </Loading>
        </Panel>
        <Panel title="撤回后会怎样？">
          <p>应用将无法再从 SEER 读取你的资料。应用内可能仍保持登录，已发表的内容不会删除。</p>
          <More href="/account/activity">查看账户活动</More>
        </Panel>
      </div>
      {selected && (
        <GrantDialog
          grant={selected}
          close={() => select(undefined)}
          refresh={(message) => {
            setNotice(message ?? "");
            select(undefined);
            resource.retry();
          }}
        />
      )}
    </>
  );
}

function usage(app: Client) {
  const condition =
    app.status === "private" ? "需要连接私网" : app.status === "verification" ? "需要双重验证" : "";
  if (!app.lastUsedAt) return condition || "可访问";
  const last =
    Date.now() - Date.parse(app.lastUsedAt) < 60_000
      ? "刚刚使用"
      : `${shortTime(app.lastUsedAt)} 使用`;
  return condition ? `${condition} · ${last}` : last;
}
function Launch({ app, open }: { app: Client; open: () => void }) {
  // Only the server supplies launchable entries. Any login challenge belongs to the application flow.
  const entry = app.entry;
  const body = (
    <>
      <Tile>
        {app.iconPixels ? (
          <AppMark pixels={app.iconPixels} />
        ) : (
          <AppIcon application={app.application} large />
        )}
      </Tile>
      <strong>
        <bdi>{app.name}</bdi>
        <span className="ac-app-environment">{app.environment}</span>
      </strong>
      <span className="ac-app-info">{usage(app)}</span>
      <span className="ac-app-action">
        <span>{entry ? "打开应用" : "查看条件"}</span>
        <Icon name={entry ? "go" : "next"} />
      </span>
    </>
  );
  return entry ? (
    <a className="ac-app-launch" href={entry} rel="noreferrer">
      {body}
    </a>
  ) : (
    <button className="ac-app-launch" type="button" aria-haspopup="dialog" onClick={open}>
      {body}
    </button>
  );
}
function Conditions({ app, close }: { app: Client; close: () => void }) {
  return (
    <Task
      title="检查访问条件"
      icon="shield-dialog"
      close={close}
      description={
        app.status === "private"
          ? `「${app.name}」需要连接私网。连接后，请重新检查。${app.proofRequired ? "登录时还需要双重验证。" : ""}`
          : `「${app.name}」暂时无法打开，请重新检查访问条件。`
      }
    >
      {app.proofRequired && <More href="/account/security">登录与安全</More>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button type="button" onClick={() => location.reload()}>
          重新检查
        </Button>
      </DialogFooter>
    </Task>
  );
}
function AppGrid({
  items,
  save,
  busy,
}: {
  items: Client[];
  save?: (app: Client) => void;
  busy?: boolean;
}) {
  const [selected, select] = useState<Client>();
  return (
    <>
      <div className={save ? "ac-app-grid" : "ac-app-grid ac-shortcuts"}>
        {items.map((app) => (
          <div className="ac-card" key={app.id}>
            <Launch app={app} open={() => select(app)} />
            {save && (
              <button
                type="button"
                className="ac-star"
                aria-pressed={app.favorite}
                aria-label={`${app.favorite ? "取消收藏" : "收藏"} ${app.name}`}
                disabled={busy}
                onClick={() => save(app)}
              >
                <Star size={18} fill={app.favorite ? "currentColor" : "none"} />
              </button>
            )}
          </div>
        ))}
      </div>
      {selected && <Conditions app={selected} close={() => select(undefined)} />}
    </>
  );
}

export function AppShortcuts() {
  const resource = useResource<{ items: Client[] }>("me/apps");
  // Among favorites and among the remaining apps, retain the server's most-recent-first order.
  const items = resource.data?.items
    .toSorted((a, b) => Number(b.favorite) - Number(a.favorite))
    .slice(0, 3);
  return (
    <section className="ac-frequent">
      <div className="ac-heading">
        <h2>常用应用</h2>
        <More href="/account/apps">全部应用</More>
      </div>
      <Loading {...resource} skeleton={<AppPlaceholders shortcuts />}>
        {items &&
          !resource.error &&
          (items.length ? <AppGrid items={items} /> : <p>暂无可用应用。</p>)}
      </Loading>
    </section>
  );
}

const categories = ["全部", "已收藏", "最近使用"] as const;
type AppFilters = { tab: (typeof categories)[number]; query: string };
const defaults: AppFilters = { tab: "全部", query: "" };

// The portal context is bound to both member and session. Never put it in history.
async function filterScope(context: string) {
  if (!crypto.subtle) return "";
  const identity = new TextEncoder().encode(`portal-apps:${context}`);
  const hash = await crypto.subtle.digest("SHA-256", identity);
  return btoa(String.fromCharCode(...new Uint8Array(hash)));
}

function replaceAppHistory(entry?: AppFilters & { scope: string; top: number }) {
  const { portalApps: _, ...state } = history.state ?? {};
  try {
    history.replaceState(entry ? { ...state, portalApps: entry } : state, "");
  } catch (error) {
    // Browsers can limit history writes. Keep filtering available in this view.
    if (!(error instanceof DOMException)) throw error;
  }
}

function useAppFilters(context: string, loaded: boolean) {
  const [filters, setFilters] = useState(defaults);
  const [scope, setScope] = useState<string>();
  const restoreTop = useRef<number | undefined>(undefined);
  useEffect(() => {
    let active = true;
    function restore(owner: string) {
      if (!active) return;
      setScope(owner);
      if (location.pathname !== "/account/apps") return;
      const saved = history.state?.portalApps;
      if (
        owner &&
        saved?.scope === owner &&
        categories.includes(saved.tab) &&
        typeof saved.query === "string"
      ) {
        setFilters({ tab: saved.tab, query: saved.query });
        if (Number.isFinite(saved.top)) restoreTop.current = saved.top;
      } else if (saved) replaceAppHistory();
    }
    void filterScope(context).then(restore, () => restore(""));
    return () => {
      active = false;
    };
  }, [context]);
  useLayoutEffect(() => {
    // Only the loaded, filtered grid is tall enough to restore the original position.
    if (loaded && scope && restoreTop.current !== undefined) {
      window.scrollTo(0, restoreTop.current);
      restoreTop.current = undefined;
    }
  }, [loaded, scope]);

  useEffect(() => {
    if (!scope) return;
    const remember = () => {
      if (restoreTop.current !== undefined || location.pathname !== "/account/apps") return;
      const previous = history.state?.portalApps;
      if (!previous && filters.tab === "全部" && !filters.query && !window.scrollY) return;
      if (
        previous?.scope === scope &&
        previous.tab === filters.tab &&
        previous.query === filters.query &&
        previous.top === window.scrollY
      )
        return;
      replaceAppHistory({ ...filters, scope, top: window.scrollY });
    };
    function follow(event: MouseEvent) {
      if (event.target instanceof Element && event.target.closest("a[href]")) remember();
    }
    // Preserve this entry on both cross-document navigation and same-document Back/Forward.
    remember();
    document.addEventListener("click", follow, true);
    window.addEventListener("scrollend", remember);
    window.addEventListener("pagehide", remember);
    return () => {
      document.removeEventListener("click", follow, true);
      window.removeEventListener("scrollend", remember);
      window.removeEventListener("pagehide", remember);
    };
  }, [filters, scope]);
  function change(next: AppFilters) {
    restoreTop.current = undefined;
    setFilters(next);
  }
  return { ...filters, change, ready: scope !== undefined };
}

export function Applications({ profile }: { profile: Profile }) {
  const resource = useResource<{ items: Client[] }>("me/apps");
  const { query, tab, change, ready } = useAppFilters(profile.context, !!resource.data);
  const search = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  async function save(app: Client) {
    if (busy || resource.refreshing) return;
    setIssue("");
    setBusy(true);
    try {
      await api("me/apps", {
        method: "PATCH",
        version: profile.context,
        body: { clientId: app.id, favorite: !app.favorite },
      });
    } catch (error) {
      setIssue(explain(error));
    } finally {
      resource.retry();
      setBusy(false);
    }
  }
  const all = resource.data?.items ?? [];
  const category =
    tab === "全部" ? all : all.filter((app) => (tab === "已收藏" ? app.favorite : app.lastUsedAt));
  const keyword = query.trim().toLowerCase();
  const items = category.filter((app) => app.name.toLowerCase().includes(keyword));

  function empty() {
    if (!all.length) {
      return profile.changing ? (
        <Empty>
          <EmptyTitle>新邮箱待确认，应用授权已暂停</EmptyTitle>
          <Button nativeButton={false} render={<a href="/account/security?edit=email" />}>
            查看邮箱变更
          </Button>
        </Empty>
      ) : (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>暂无可用应用</EmptyTitle>
            <EmptyDescription>如果你需要使用某个应用，请联系管理员确认访问权限。</EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" disabled={resource.refreshing} onClick={resource.retry}>
            重新加载
          </Button>
        </Empty>
      );
    }
    if (!category.length) {
      const favorite = tab === "已收藏";
      return (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{favorite ? "还没有收藏应用" : "暂无使用记录"}</EmptyTitle>
            <EmptyDescription>
              {favorite
                ? "点按应用旁的星标，就能在这里快速找到它。"
                : "用 SEER 登录应用后，最近使用的应用会显示在这里。"}
            </EmptyDescription>
          </EmptyHeader>
          <Button variant="outline" onClick={() => change({ tab: "全部", query })}>
            {keyword ? "在全部应用中搜索" : "查看全部应用"}
          </Button>
        </Empty>
      );
    }
    return (
      <Empty>
        <EmptyTitle>没有匹配的应用，试试更换关键词或切换分类</EmptyTitle>
        <Button
          variant="outline"
          onClick={() => {
            change({ tab, query: "" });
            search.current?.focus();
          }}
        >
          清除搜索
        </Button>
      </Empty>
    );
  }
  return (
    <>
      {!resource.error && (!resource.data || !!all.length) && (
        <div className="ac-toolbar ac-app-toolbar">
          <div className="ac-search">
            <Icon name="search" />
            <Input
              ref={search}
              type="search"
              aria-label="搜索应用"
              placeholder="搜索应用"
              autoComplete="off"
              disabled={!ready}
              value={query}
              onChange={(event) => change({ tab, query: event.target.value })}
            />
          </div>
          <fieldset className="ac-tabs" aria-label="筛选应用">
            {categories.map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                disabled={!ready}
                onClick={() => change({ tab: key, query })}
              >
                {key}
              </button>
            ))}
          </fieldset>
        </div>
      )}
      {issue && <Notice message={issue} danger />}
      <Loading {...resource} skeleton={<AppPlaceholders shortcuts={false} />}>
        {ready &&
          resource.data &&
          !resource.error &&
          (items.length ? (
            <AppGrid items={items} save={save} busy={busy || resource.refreshing} />
          ) : (
            <div className="ac-app-empty" role="status">
              {empty()}
            </div>
          ))}
      </Loading>
    </>
  );
}
