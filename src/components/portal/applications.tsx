"use client";

import { Star } from "lucide-react";
import { type FormEvent, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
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
  fullTime,
  Icon,
  More,
  Panel,
  Row,
  StatusBadge,
  shortTime,
  Task,
  TaskActions,
  Tile,
} from "./common";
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
  restricted = false,
}: {
  application: string | null;
  large?: boolean;
  restricted?: boolean;
}) {
  const name = application?.startsWith("blog")
    ? "book"
    : application?.includes("analytics")
      ? "chart"
      : "grid";
  return (
    <Icon
      name={large ? name : restricted && name === "chart" ? "chart-restricted" : `${name}-row`}
    />
  );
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
        icon="unlink-dialog"
        title={`撤回 ${grant.name} 的授权？`}
        close={close}
        busy={busy}
        description={`${grant.name} 将不能再读取你的${scopeNames(grant)}。已发表的内容不会删除。其他应用不受影响。`}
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
      title={grant.name}
      close={close}
      description="你已同意此应用访问以下账户资料。再次授权仍需通过应用的访问检查。"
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
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
        <Button variant="destructive" onClick={() => setKey(crypto.randomUUID())}>
          撤销授权
        </Button>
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
      <h1>资料授权</h1>
      {notice && <Notice message={notice} />}
      <div className="ac-columns ac-consents">
        <Panel title="已授权的应用">
          {!resource.data || resource.error ? (
            <Loading {...resource} />
          ) : !resource.data.items.length ? (
            <Nothing title="没有已授权的应用" />
          ) : (
            <div className="ac-rows">
              {resource.data.items.map((grant) => (
                <div key={grant.version} className="ac-grant">
                  <Row
                    label={`管理授权 ${grant.name}`}
                    icon={<AppIcon application={grant.application} />}
                    title={grant.name}
                    detail={scopeNames(grant)}
                    trailing={<StatusBadge tone="info">查看</StatusBadge>}
                    onClick={() => select(grant)}
                  />
                </div>
              ))}
            </div>
          )}
        </Panel>
        <Panel title="撤回后会怎样？">
          <p>应用不能再读取新资料。已提交的文章和评论仍由该应用保存。</p>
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

function status(app: Client) {
  if (app.status === "private") return "需要连接私网";
  if (app.status === "verification") return "需要验证";
  return "可访问";
}
function usage(app: Client) {
  if (app.status !== "available" || !app.lastUsedAt) return status(app);
  if (Date.now() - Date.parse(app.lastUsedAt) < 60_000) return "刚刚使用";
  return `${shortTime(app.lastUsedAt)} 使用`;
}
function Launch({ app, open }: { app: Client; open: () => void }) {
  const body = (
    <>
      <Tile>
        {app.iconPixels ? (
          <AppMark pixels={app.iconPixels} />
        ) : (
          <AppIcon application={app.application} large />
        )}
      </Tile>
      <Icon name="go" />
      <strong>
        {app.name} · {app.environment}
      </strong>
      <span className="ac-app-info">
        {app.favorite ? "已收藏 · " : ""}
        {usage(app)}
      </span>
    </>
  );
  return app.entry ? (
    <a
      className="ac-app-launch"
      href={app.entry}
      rel="noreferrer"
      onClick={
        app.proofRequired
          ? (event) => {
              event.preventDefault();
              open();
            }
          : undefined
      }
    >
      {body}
    </a>
  ) : (
    <button className="ac-app-launch" type="button" onClick={open}>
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
      description={`${app.name}${app.status === "private" ? " 需要连接私网。连接后请刷新应用列表。" : ""}${app.proofRequired ? " 要求双重验证。你可以在「登录与安全」中管理验证方式。" : ""}`}
    >
      {app.entry && (
        <Button nativeButton={false} render={<a href={app.entry} rel="noreferrer" />}>
          前往应用验证
        </Button>
      )}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          取消
        </Button>
        <Button
          variant={app.entry ? "outline" : "default"}
          nativeButton={false}
          render={<a href="/account/security" />}
        >
          登录与安全
        </Button>
      </DialogFooter>
    </Task>
  );
}
function Launcher({ profile }: { profile?: Profile }) {
  const resource = useResource<{ items: Client[] }>("me/apps");
  const [query, search] = useState("");
  const [tab, setTab] = useState("全部");
  const [selected, select] = useState<Client>();
  const [busy, setBusy] = useState(false);
  const [issue, setIssue] = useState("");
  async function save(app: Client) {
    if (busy || !profile) return;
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
  const items = profile
    ? all.filter(
        (a) =>
          a.name.toLowerCase().includes(query.trim().toLowerCase()) &&
          (tab === "全部" || (tab === "已收藏" ? a.favorite : a.lastUsedAt)),
      )
    : all.slice(0, 3);
  const recent = items.filter((a) => a.lastUsedAt);
  return (
    <>
      {profile ? (
        <div className="ac-toolbar">
          <div className="ac-search">
            <Icon name="search" />
            <Input
              type="search"
              aria-label="搜索应用"
              placeholder="搜索应用"
              value={query}
              onChange={(e) => search(e.target.value)}
            />
          </div>
          <div className="ac-tabs">
            {["全部", "已收藏", "最近使用"].map((key) => (
              <button
                key={key}
                type="button"
                aria-pressed={tab === key}
                onClick={() => setTab(key)}
              >
                {key}
              </button>
            ))}
          </div>
        </div>
      ) : (
        <div className="ac-heading ac-desktop">
          <h2>常用应用</h2>
          <a className="ac-link" href="/account/apps">
            全部应用
          </a>
        </div>
      )}
      {issue && <Notice message={issue} danger />}
      {!resource.data || resource.error ? (
        <Loading {...resource} />
      ) : !items.length ? (
        <Nothing
          title={
            profile?.changing
              ? "邮箱变更待确认"
              : all.length
                ? "没有符合条件的应用"
                : "暂无可用应用"
          }
        />
      ) : (
        <div className={profile ? "ac-app-grid" : "ac-app-grid ac-shortcuts"}>
          {items.map((app) => (
            <div className="ac-card" key={app.id}>
              <Launch app={app} open={() => select(app)} />
              {profile && (
                <button
                  type="button"
                  className="ac-star"
                  aria-pressed={app.favorite}
                  aria-label={`${app.favorite ? "取消收藏" : "收藏"} ${app.name}`}
                  disabled={busy}
                  onClick={() => save(app)}
                >
                  <Star size={17} strokeWidth={app.favorite ? 2.6 : 1.65} />
                </button>
              )}
            </div>
          ))}
        </div>
      )}
      {profile && (
        <Panel title="最近使用">
          {recent.length > 0 && !resource.error ? (
            <div className="ac-rows">
              {recent.map((app) => (
                <Row
                  key={app.id}
                  icon={
                    app.iconPixels ? (
                      <AppMark pixels={app.iconPixels} />
                    ) : (
                      <AppIcon application={app.application} restricted={app.proofRequired} />
                    )
                  }
                  title={app.name}
                  detail={app.lastUsedAt && shortTime(app.lastUsedAt)}
                  trailing={
                    <StatusBadge tone={app.status === "available" ? "success" : "warning"}>
                      {status(app)}
                    </StatusBadge>
                  }
                  href={app.status === "available" && app.entry ? app.entry : undefined}
                  onClick={() => select(app)}
                />
              ))}
            </div>
          ) : (
            <p>暂无使用记录</p>
          )}
          <More href="/account/consents">管理授权资料</More>
        </Panel>
      )}
      {selected && <Conditions app={selected} close={() => select(undefined)} />}
    </>
  );
}
export function AppShortcuts() {
  return <Launcher />;
}
export function Applications({ profile }: { profile: Profile }) {
  return (
    <>
      <h1>我的应用</h1>
      <Launcher profile={profile} />
    </>
  );
}
