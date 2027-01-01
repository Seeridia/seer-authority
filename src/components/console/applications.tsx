"use client";

import {
  ArrowRight,
  ChevronRight,
  KeyRound,
  PanelsTopLeft,
  PanelTop,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Vault,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type ReactNode, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { DialogFooter } from "@/components/ui/dialog";
import { Placeholder } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { Loading, Nothing, useResource, when } from "@/components/workspace";
import { type Application, effective } from "@/lib/policy";
import { AppIconEditor } from "./app-icon-editor";
import {
  applicationReads,
  applicationScope,
  clientIdentity,
  clientTab,
  deliveryStatus,
} from "./application-model";
import { DirectoryBack } from "./application-navigation";
import {
  AppDirectorySkeleton,
  ClientPage,
  ClientSkeleton,
  DirectoryList,
} from "./application-pages";
import styles from "./applications.module.css";
import { EventDetail } from "./audit";
import { CopyValue, frameFor, type Snapshot, Title } from "./blocks";
import { ClientEditor, Policy } from "./client-editor";
import { ClientReview, ClientToggle, DeliveryInstructions, Receipt } from "./client-lifecycle";
import {
  Choice,
  Details,
  RowPlaceholders,
  Search,
  Status,
  TablePlaceholder,
  Task,
  Tile,
  tableColumns,
} from "./common";
import { useCopy } from "./copy";
import copyStyles from "./copy.module.css";
import {
  type Apps,
  type Client,
  type Event,
  eventNames,
  type Group,
  groupLabel,
  type Page,
  reasons,
  short,
} from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";
import { readSetup, resumeSetup, settingsPath, setupChecks, setupPath } from "./setup-model";
import { useClient, useClients } from "./use-clients";

const statuses = { "": "全部状态", enabled: "已启用", disabled: "未启用", pending: "待交付" };
const access = {
  "": "访问范围",
  private: "仅私有网络",
  public: "不限网络",
  listed: "个人中心显示",
  hidden: "个人中心隐藏",
};
function AppTile({ item }: { item: Client }) {
  if (item.iconPixels) return <AppMark pixels={item.iconPixels} />;
  return item.requiresMfa ? <Tile icon={ShieldCheck} /> : <Tile icon={PanelsTopLeft} />;
}
function State({ item }: { item: Client }) {
  return (
    <Status tone={item.enabled ? "success" : "muted"}>{item.enabled ? "已启用" : "未启用"}</Status>
  );
}

function Changes({ item }: { item: Client }) {
  const { revision } = useAdmin();
  const records = useResource<Page<Event>>(`admin/audit?target=${item.id}&limit=3`, revision);
  const [selected, inspect] = useState<Event>();
  return (
    <section className="adm-card">
      <div className="adm-between">
        <h2>变更记录</h2>
        <a href={`/admin/audit?target=${item.id}`} className="adm-link">
          审计日志
        </a>
      </div>
      <Loading {...records} skeleton={<RowPlaceholders />}>
        {records.data &&
          (!records.data.items.length ? (
            <p className="adm-note">暂无变更记录</p>
          ) : (
            <div className="adm-rows">
              {records.data.items.map((event) => {
                const Icon =
                  event.action === "client.delivery"
                    ? KeyRound
                    : event.action === "client.create"
                      ? PanelTop
                      : ShieldCheck;
                return (
                  <button
                    type="button"
                    className="adm-row adm-change"
                    key={event.id}
                    onClick={() => inspect(event)}
                  >
                    <Icon />
                    <span className="adm-grow">
                      {eventNames[event.action] ?? event.action}
                      {event.action === "client.delivery" &&
                        event.reason &&
                        reasons[event.reason] &&
                        ` · ${reasons[event.reason]}`}
                    </span>
                    <small>{when(event.at)}</small>
                    <ChevronRight />
                  </button>
                );
              })}
            </div>
          ))}
      </Loading>
      <EventDetail item={selected} close={() => inspect(undefined)} />
    </section>
  );
}
function Integration({ item, issuer }: { item: Client; issuer: string }) {
  const clipboard = useCopy("已复制配置模板。请在应用服务端填入交付文件中的 clientSecret。");
  if (!item.configured || !item.redirectUris[0]) return null;
  const redirect = URL.parse(item.redirectUris[0]);
  if (!redirect) return null;
  const template = [
    `SEER_ISSUER=${issuer}`,
    `SEER_CLIENT_ID=${item.id}`,
    "SEER_CLIENT_SECRET=<clientSecret>",
    `SEER_APP_URL=${redirect.origin}`,
  ].join("\n");
  return (
    <section className="adm-card">
      <div className="adm-between">
        <h2>OIDC 接入</h2>
        <button type="button" className="adm-link" onClick={clipboard.copy}>
          复制环境变量
        </button>
      </div>
      <Details
        items={[
          ["签发方", <CopyValue key="issuer" label="复制签发方" value={issuer} />],
          [
            "发现文档",
            <a
              key="discovery"
              className="adm-link"
              href={`${issuer}/.well-known/openid-configuration`}
              target="_blank"
              rel="noreferrer"
            >
              打开配置
            </a>,
          ],
          ["授权方式", "授权码 · PKCE S256 · nonce"],
          ["客户端认证", <code key="method">client_secret_basic</code>],
        ]}
      />
      <div className="adm-label">
        <strong>应用服务端配置</strong>
        <code key={template} ref={clipboard.target} className={copyStyles.template}>
          {template}
        </code>
      </div>
      {clipboard.feedback}
      <p className="adm-note">请仅在应用服务端将 &lt;clientSecret&gt; 替换为交付文件中的密钥。</p>
      {redirect.pathname !== "/auth/callback" && (
        <p className="adm-note">
          此地址与 SDK 默认回调路径不同。请将客户端回调路径设为 {redirect.pathname}。
        </p>
      )}
      {item.requiresMfa && (
        <p className="adm-note">
          每次管理请求都要用独立的服务凭据在线复核访问资格。无法复核时须拒绝访问。
        </p>
      )}
    </section>
  );
}

function ClientView({
  item,
  apps,
  app,
  data,
  refreshing,
  children,
}: {
  children: ReactNode;
  item: Client;
  apps: Apps;
  app: Application;
  data: Snapshot;
  refreshing: boolean;
}) {
  const { admin, confirm, refresh } = useAdmin();
  const [task, show] = useState<"edit" | "policy" | "receipt">();
  const close = () => show(undefined);
  const params = useSearchParams();
  const groups = data.groups;
  const setup = params.get("from") === "setup" ? readSetup(params) : undefined;
  const progress = setup ?? resumeSetup(admin, item.id);
  const mode = progress?.mode ?? (effective(data.book, app).origins.length ? "embedded" : "oidc");
  const checks = setupChecks(data.book, app, item, mode, frameFor(data, app).origin);
  const checkPath = setupPath(item.id, {
    ...(progress ?? readSetup(new URLSearchParams({ mode }))),
    step: "check",
  });
  const { scope } = applicationScope(data.book, app, groups);
  const ready = item.delivery === "ready";
  const pending = item.delivery === "pending";
  const title = item.name || item.id;
  const editable = item.configured && !!item.application;
  function rotate() {
    confirm({
      title: "申请轮换凭据？",
      summary: `「${title}」的客户端密钥和服务凭据将一同轮换。受控交付完成后，旧凭据失效，现有授权将被撤销。`,
      verificationTarget: clientIdentity(item),
      review: <ClientReview item={item} groups={groups} scope={scope} />,
      path: `clients/${item.id}/rotate-secret`,
      method: "POST",
      version: item.version,
      danger: true,
      accept: "申请轮换",
      success: "已申请轮换凭据。",
    });
  }
  return (
    <>
      <section className={`adm-card adm-summary adm-client-summary ${styles.summary}`}>
        <div className="adm-label">
          <strong>应用标识 · {item.application || item.id}</strong>
          {item.application && (
            <a className="adm-link" href={setupPath(item.id, progress) + "&environments=1"}>
              管理环境
            </a>
          )}
          {!setup && (
            <a className="adm-link sa-back" href={setupPath(item.id, progress)}>
              安装 SDK 与检查接入配置
            </a>
          )}
          {refreshing ? (
            <small role="status">正在更新配置和访问策略…</small>
          ) : (
            <>
              {!editable && <p role="alert">登记信息与策略不匹配，请核对配置。</p>}
              {editable &&
                !item.enabled &&
                (checks.config || checks.access || checks.embed || checks.credential) && (
                  <p role="status">
                    {checks.credential || checks.config || checks.embed || checks.access}{" "}
                    <a className="adm-link" href={checkPath}>
                      查看接入待办
                    </a>
                  </p>
                )}
              {editable && item.enabled && (
                <a className="adm-link" href={checkPath}>
                  {Object.values(checks).some(Boolean) ? "查看接入待办" : "验证实际登录"}
                </a>
              )}
              {editable &&
                ready &&
                !item.credentialIssue &&
                !item.canEnable &&
                !item.requiresReadback && (
                  <small>请核对协议和凭据。严格登录还需有效的在线复核凭据，如已过期请轮换。</small>
                )}
            </>
          )}
        </div>
        {item.application && (editable || item.enabled) && (
          <div className="adm-pair">
            <ClientToggle
              item={item}
              groups={groups}
              scope={scope}
              disabled={refreshing}
              issues={checks}
            />
          </div>
        )}
      </section>
      <div className="adm-split adm-client-split">
        <div className="adm-stack">
          <section className="adm-card adm-connection" id="client-callbacks" tabIndex={-1}>
            <div className="adm-between">
              <h2>连接配置</h2>
              {editable && (
                <button
                  className="adm-link"
                  type="button"
                  disabled={refreshing || !ready || item.requiresReadback}
                  onClick={() => show("edit")}
                >
                  编辑配置
                </button>
              )}
            </div>
            <div className="adm-label">
              <strong>客户端 ID</strong>
              <CopyValue value={item.id} label="复制客户端 ID" />
              <strong>回调地址</strong>
              {item.redirectUris.map((uri) => (
                <CopyValue key={uri} value={uri} label="复制回调地址" />
              ))}
            </div>
            <Details
              items={[
                ["配置来源", item.managed ? "控制台登记" : "部署预设"],
                ["授权范围", <code key="scopes">{item.scopes?.join(" ") || "未配置"}</code>],
              ]}
            />
            <p className="adm-note">应用只可请求此处列出的账户资料。用户仍需确认实际授权范围。</p>
          </section>
          {children}
          <Integration item={item} issuer={apps.issuer} />
          <section className="adm-card">
            <div className="adm-between">
              <h2>登记时的登录要求</h2>
              <button type="button" className="adm-link" onClick={() => show("policy")}>
                查看详情
              </button>
            </div>
            <Policy item={item} groups={groups} />
            <a
              className="adm-link"
              href={
                setup
                  ? settingsPath(item.id, "access", setup)
                  : `/admin/clients/${item.id}?tab=access`
              }
            >
              查看已发布的访问策略
            </a>
          </section>
        </div>
        <div className="adm-stack">
          <section className="adm-card adm-credentials" id="client-credentials" tabIndex={-1}>
            <div className="adm-between">
              <h2>客户端凭据</h2>
              <button type="button" className="adm-link" onClick={() => show("receipt")}>
                交付记录
              </button>
            </div>
            <div className="adm-row">
              <Tile icon={Vault} />
              <div className="adm-label">
                <strong>{deliveryStatus(item).label}</strong>
                <small>
                  {item.lastRotationAt ? `上次轮换 · ${when(item.lastRotationAt)}` : "暂无轮换记录"}
                </small>
              </div>
            </div>
            {(!pending || !item.credentialIssue) && (
              <p>
                {checks.credential ||
                  "轮换后，请由指定接收方通过受控渠道获取新凭据并更新应用。控制台不显示密钥。"}
              </p>
            )}
            <DeliveryInstructions item={item} />
            {pending && (
              <Button disabled={refreshing} onClick={refresh}>
                {refreshing ? "正在刷新…" : "刷新状态"}
              </Button>
            )}
            {editable && (
              <Button
                variant="outline"
                disabled={refreshing || pending || item.requiresReadback}
                onClick={rotate}
              >
                <RefreshCw data-icon="inline-start" />
                轮换凭据
              </Button>
            )}
          </section>
          {!item.managed && item.application && (
            <section className="adm-card adm-stack">
              <h2>应用外观</h2>
              <p>图标只用于标识此客户端，不改变部署预设。</p>
              <AppIconEditor
                item={item}
                refreshing={refreshing}
                key={`${item.id}.${item.version}`}
              />
            </section>
          )}
          <Changes item={item} />
        </div>
      </div>
      {task === "edit" && editable && (
        <ClientEditor
          client={item}
          clients={apps.items}
          limits={apps.registrationLimits}
          available={apps.catalog}
          groups={groups}
          close={close}
        />
      )}
      {task === "receipt" && <Receipt item={item} close={close} />}
      <Task
        open={task === "policy"}
        close={close}
        title="核对访问策略"
        description={
          item.purpose === "admin"
            ? "严格登录仅限指定权限组成员，须验证邮箱并启用一次性密码（TOTP）。应用还需在线复核每次管理请求。"
            : "普通登录按账户设置执行双重验证。最终访问资格由已发布的访问策略决定。"
        }
      >
        <Details
          items={[
            ["应用", title],
            ["配置版本", `v${item.version}`],
          ]}
        />
        <Policy item={item} groups={groups} />
        {item.group && (
          <a href={`/admin/groups?group=${item.group}`} className="adm-link">
            查看权限组成员
            <ArrowRight />
          </a>
        )}
        <DialogFooter>
          <Button onClick={close}>关闭</Button>
        </DialogFooter>
      </Task>
    </>
  );
}

function ClientDirectory({ apps, groups }: { apps: Apps; groups?: Group[] }) {
  const { items, catalog } = apps;
  const params = useSearchParams();
  const [task, show] = useState<"add" | "receipts" | "filter">();
  const [query, search] = useState("");
  const [status, setStatus] = useState(params.get("status") ?? "");
  const [scope, setScope] = useState("");
  const [receipt, inspect] = useState<string>();
  const selected = items.find((item) => item.id === receipt);
  const close = () => show(undefined);
  const visible = items.filter((item) => {
    if (
      (status === "enabled" && !item.enabled) ||
      (status === "disabled" && item.enabled) ||
      (status === "pending" && item.delivery !== "pending" && !item.requiresReadback)
    )
      return false;
    if (
      (scope === "listed" && !item.listed) ||
      (scope === "hidden" && item.listed) ||
      (scope === "private" && !item.private) ||
      (scope === "public" && item.private)
    )
      return false;
    return `${item.name ?? ""} ${item.id} ${item.application} ${item.environment}`
      .toLowerCase()
      .includes(query.trim().toLowerCase());
  });
  function reset() {
    search("");
    setStatus("");
    setScope("");
    if (params.has("status")) window.history.replaceState(null, "", "/admin/clients?catalog=1");
  }
  const add = () => show("add");
  const filters = (
    <>
      <Search
        label="搜索应用"
        placeholder="搜索应用、环境或客户端 ID"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      <Choice
        items={statuses}
        label="应用状态"
        value={status}
        onChange={(e) => setStatus(e.target.value)}
      />
      <Choice
        items={access}
        label="访问范围"
        value={scope}
        onChange={(e) => setScope(e.target.value)}
      />
    </>
  );
  const pending = items.filter((item) => item.delivery === "pending" || item.requiresReadback);
  function receiptRow(item: Client) {
    return (
      <button type="button" className="adm-row" key={item.id} onClick={() => inspect(item.id)}>
        <Tile icon={Vault} tone={item.delivery === "pending" ? "warning" : "info"} />
        <span className="adm-label">
          <strong>{item.name || item.id}</strong>
          <small>{deliveryStatus(item).label}</small>
        </span>
        <ChevronRight />
      </button>
    );
  }
  return (
    <>
      <DirectoryBack />
      <Title title="登记与交付记录">
        <Button onClick={add}>
          <Plus data-icon="inline-start" />
          登记应用
        </Button>
      </Title>
      <div className="adm-between adm-narrow adm-meta">
        <span>共 {visible.length} 个客户端</span>
        <button type="button" className="adm-link adm-end" onClick={() => show("filter")}>
          <SlidersHorizontal />
          筛选
        </button>
        <button type="button" className="adm-link adm-reset" onClick={reset}>
          重置
        </button>
      </div>
      <section className="adm-table-box">
        <div className="adm-wide adm-toolbar">
          {filters}
          <button type="button" className="adm-link adm-reset adm-end" onClick={reset}>
            <SlidersHorizontal />
            {query || status || scope ? "重置筛选" : "所有客户端"}
          </button>
        </div>
        {!visible.length ? (
          <Nothing
            title={items.length ? "没有匹配的应用" : "尚未登记应用"}
            hint={
              items.length ? "请更换搜索词或重置筛选条件。" : "登记前请确认应用用途和回调地址。"
            }
          />
        ) : (
          <Table className="adm-table adm-apps" aria-label="已接入应用">
            <TableHeader>
              <TableRow>
                {tableColumns.apps.map((label) => (
                  <TableHead key={label}>{label}</TableHead>
                ))}
                <TableHead aria-label="详情" />
              </TableRow>
            </TableHeader>
            <TableBody>
              {visible.map((item) => (
                <TableRow key={item.id}>
                  <TableCell>
                    <a className="adm-row-link adm-app-link" href={`/admin/clients/${item.id}`}>
                      <AppTile item={item} />
                      <span className="adm-label">
                        <strong>{item.name || item.id}</strong>
                        <small title={item.id}>
                          {item.application} / {item.environment} · {short(item.id)}
                        </small>
                      </span>
                    </a>
                  </TableCell>
                  <TableCell>{item.group ? groupLabel(groups, item.group) : "有效账户"}</TableCell>
                  <TableCell>{item.private ? "仅私有网络" : "不限网络"}</TableCell>
                  <TableCell>{item.requiresMfa ? "需要" : "不额外要求"}</TableCell>
                  <TableCell>{item.listed ? "显示" : "隐藏"}</TableCell>
                  <TableCell>
                    <State item={item} />
                  </TableCell>
                  <TableCell data-pending={item.delivery === "pending"}>
                    {deliveryStatus(item).label}
                  </TableCell>
                  <TableCell>
                    <ChevronRight />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
        <div className="adm-pagination adm-wide">
          <span>共 {visible.length} 个客户端</span>
          <span>第 1 页，共 1 页</span>
        </div>
      </section>
      <section className="adm-wide adm-handoff adm-row">
        <Vault />
        <div className="adm-label">
          <strong>凭据通过受控渠道交付</strong>
          <span>可在此查看交付状态和上次轮换时间，无法查看凭据明文。</span>
        </div>
        <button className="adm-link" type="button" onClick={() => show("receipts")}>
          <ArrowRight />
          查看交付记录
        </button>
      </section>
      <div className="adm-narrow adm-between">
        <h2>交付状态</h2>
        <button className="adm-link" type="button" onClick={() => show("receipts")}>
          全部记录
        </button>
      </div>
      <div className="adm-narrow adm-card adm-rows">
        {pending.length ? pending.map(receiptRow) : <p className="adm-note">暂无待处理的交付。</p>}
      </div>
      <p className="adm-narrow adm-note">
        <ShieldCheck />
        新登记的客户端默认停用。凭据由接收方签收，控制台仅显示交付状态。
      </p>
      {task === "add" && (
        <ClientEditor
          clients={items}
          limits={apps.registrationLimits}
          available={catalog}
          groups={groups}
          close={close}
        />
      )}
      <Task open={task === "filter"} close={close} title="筛选应用">
        <div className="adm-form">{filters}</div>
        <DialogFooter>
          <Button variant="outline" onClick={reset}>
            重置
          </Button>
          <Button onClick={close}>查看 {visible.length} 个客户端</Button>
        </DialogFooter>
      </Task>
      <Task
        open={task === "receipts" && !selected}
        close={close}
        title="凭据交付总览"
        description="选择应用查看交付详情。"
      >
        <div className="adm-rows">
          {items.length ? items.map(receiptRow) : <Nothing title="尚未登记应用" />}
        </div>
      </Task>
      {selected && <Receipt item={selected} close={() => inspect(undefined)} />}
    </>
  );
}
export function ApplicationList({ clientId }: { clientId?: string }) {
  const { revision, refresh } = useAdmin();
  const params = useSearchParams();
  const tab = clientTab(params.get("tab"));
  const catalog = params.has("catalog");
  const reads = applicationReads(clientId, tab, catalog);
  const apps = useClients(reads.clients, revision);
  const client = useClient(reads.client, revision);
  const policies = useResource<Snapshot>(reads.policies, revision);
  const groups = useResource<{ items: Group[] }>(reads.groups, revision);
  const waiting = [
    reads.clients ? apps : undefined,
    reads.client ? client : undefined,
    reads.policies ? policies : undefined,
    reads.groups ? groups : undefined,
  ].find((resource) => resource && !resource.data);
  const data = policies.data;
  const list = apps.data;
  const item = clientId
    ? (client.data ?? list?.items.find((record) => record.id === clientId))
    : undefined;
  const app = clientId ? data?.apps.find((record) => record.id === clientId) : undefined;
  return (
    <Screen page="clients">
      {waiting?.error && (clientId || catalog) && <DirectoryBack />}
      <Loading
        error={waiting?.error}
        retry={waiting?.retry ?? refresh}
        skeleton={<ClientListSkeleton detail={!!clientId} catalog={catalog} />}
      >
        {!waiting &&
          (clientId ? (
            <ClientPage id={clientId} tab={tab} item={item} app={app} data={data}>
              {(embedding) =>
                list &&
                app &&
                data &&
                item && (
                  <ClientView
                    key={`${item.id}.${item.version}`}
                    refreshing={apps.refreshing || policies.refreshing}
                    item={item}
                    app={app}
                    data={data}
                    apps={list}
                  >
                    {embedding}
                  </ClientView>
                )
              }
            </ClientPage>
          ) : (
            list &&
            (catalog ? (
              <ClientDirectory apps={list} groups={groups.data?.items} />
            ) : (
              data && <DirectoryList apps={list} data={data} />
            ))
          ))}
      </Loading>
    </Screen>
  );
}

function ClientListSkeleton({ detail, catalog }: { detail: boolean; catalog: boolean }) {
  const tab = clientTab(useSearchParams().get("tab"));
  if (detail) return <ClientSkeleton tab={tab} />;
  if (catalog)
    return (
      <>
        <Title title="登记与交付记录" />
        <div className="adm-table-box">
          <div className="adm-toolbar">
            <Placeholder className="sk-field" />
          </div>
          <TablePlaceholder kind="apps" />
        </div>
      </>
    );
  return (
    <>
      <Title title="应用">
        <Placeholder className="sk-action" />
      </Title>
      <div className="sa-filters">
        <Placeholder className="sk-field" />
        <Placeholder className="sk-action" />
      </div>
      <AppDirectorySkeleton />
    </>
  );
}
