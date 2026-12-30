"use client";

import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  CircleHelp,
  KeyRound,
  Link2,
  PanelsTopLeft,
  PanelTop,
  PenLine,
  Plus,
  RefreshCw,
  ShieldCheck,
  SlidersHorizontal,
  Vault,
} from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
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
import {
  AppDirectorySkeleton,
  ClientPage,
  ClientSkeleton,
  DirectoryList,
} from "./application-pages";
import { EventDetail } from "./audit";
import { Title } from "./blocks";
import { ClientEditor, Policy } from "./client-editor";
import {
  Choice,
  Details,
  Heading,
  RowPlaceholders,
  Search,
  Status,
  TablePlaceholder,
  Task,
  Tile,
  tableColumns,
} from "./common";
import {
  type Apps,
  type Client,
  day,
  type Event,
  eventNames,
  type Group,
  groupLabel,
  type Page,
  short,
} from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";

const delivery = { external: "外部登记", pending: "等待签收", ready: "已交付" };
const statuses = { "": "全部状态", enabled: "已启用", disabled: "已停用", pending: "等待签收" };
const access = {
  "": "访问范围",
  private: "仅私有网络",
  public: "不限网络",
  listed: "个人中心显示",
  hidden: "个人中心隐藏",
};
function deliveryLabel(item: Client) {
  return item.requiresReadback ? "待核实" : delivery[item.delivery];
}
function AppTile({ item }: { item: Client }) {
  if (item.iconPixels) return <AppMark pixels={item.iconPixels} />;
  return item.requiresMfa ? (
    <Tile icon={ShieldCheck} tone="warning" />
  ) : (
    <Tile icon={PanelsTopLeft} tone="info" />
  );
}
function State({ item }: { item: Client }) {
  return (
    <Status tone={item.enabled ? "success" : "muted"}>{item.enabled ? "已启用" : "已停用"}</Status>
  );
}

function Receipt({ item, close }: { item: Client; close: () => void }) {
  const { refresh } = useAdmin();
  const [help, setHelp] = useState(false);
  return (
    <Task
      open
      close={close}
      title="凭据交付记录"
      description="只有指定接收方可通过受控渠道获取凭据。控制台不显示密钥。"
    >
      <Details
        items={[
          ["应用", item.name || item.id],
          ["交付状态", deliveryLabel(item)],
          ["最近交付", item.lastDeliveryAt ? when(item.lastDeliveryAt) : "暂无记录"],
          ["上次轮换", item.lastRotationAt ? when(item.lastRotationAt) : "暂无记录"],
          ...(item.operationId ? [["操作编号", item.operationId] as [string, string]] : []),
        ]}
      />
      <div className="adm-row">
        <Tile icon={Vault} />
        <div className="adm-label">
          <strong>受控交付渠道</strong>
          <small>接收方签收后标记为已交付。</small>
        </div>
      </div>
      <button
        type="button"
        className="adm-link"
        aria-expanded={help}
        onClick={() => setHelp(!help)}
      >
        <CircleHelp />
        交付遇到问题
      </button>
      {help && <p>请与指定接收方核对交付文件和操作编号。确认结果前，请勿重复申请轮换。</p>}
      <DialogFooter>
        <Button variant="outline" onClick={close}>
          返回
        </Button>
        <Button onClick={refresh}>刷新状态</Button>
      </DialogFooter>
    </Task>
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
                    <span className="adm-grow">{eventNames[event.action] ?? event.action}</span>
                    <small>{day(event.at)}</small>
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
  const [notice, setNotice] = useState("");
  if (!item.configured || !item.redirectUris[0]) return null;
  const redirect = new URL(item.redirectUris[0]);
  const template = [
    `SEER_ISSUER=${issuer}`,
    `SEER_CLIENT_ID=${item.id}`,
    "SEER_CLIENT_SECRET=<clientSecret>",
    `SEER_APP_URL=${redirect.origin}`,
  ].join("\n");
  async function copy() {
    try {
      await navigator.clipboard.writeText(template);
      setNotice("已复制配置模板。请在应用服务端填入交付文件中的 clientSecret。");
    } catch {
      setNotice("复制失败，请手动复制应用服务端配置。");
    }
  }
  return (
    <section className="adm-card">
      <div className="adm-between">
        <h2>OIDC 接入</h2>
        <button type="button" className="adm-link" onClick={copy}>
          复制环境变量
        </button>
      </div>
      <Details
        items={[
          ["Issuer", <code key="issuer">{issuer}</code>],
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
        {template.split("\n").map((line) => (
          <code key={line}>{line}</code>
        ))}
      </div>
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
      {notice && <p role="status">{notice}</p>}
    </section>
  );
}

function ClientView({
  item,
  apps,
  groups,
  refreshing,
}: {
  item: Client;
  apps: Apps;
  groups?: Group[];
  refreshing: boolean;
}) {
  const { confirm } = useAdmin();
  const [task, show] = useState<"edit" | "policy" | "receipt">();
  const close = () => show(undefined);
  const path = `clients/${item.id}`;
  const ready = item.delivery === "ready";
  const pending = item.delivery === "pending";
  const title = item.name || item.id;
  const editable = item.configured && !!item.application;
  function toggle() {
    confirm({
      title: item.enabled ? "停用应用？" : "启用应用？",
      summary: item.enabled
        ? `「${title}」将无法获取新授权。现有授权将被撤销，应用会话在下次复核时失效。`
        : `「${title}」将在 ${item.redirectUris.join("、")} 接收登录结果。谁能登录仍由访问策略决定。`,
      review: <Policy item={item} groups={groups} />,
      path,
      method: "PATCH",
      version: item.version,
      body: { enabled: !item.enabled },
      danger: item.enabled,
      success: item.enabled ? "应用已停用。" : "应用已启用。",
    });
  }
  function rotate() {
    confirm({
      title: "申请轮换凭据？",
      summary: `「${title}」的客户端密钥和服务凭据将一同轮换。受控交付完成后，旧凭据失效，现有授权将被撤销。`,
      path: `${path}/rotate-secret`,
      method: "POST",
      version: item.version,
      danger: true,
      accept: "申请轮换",
      success: "已申请轮换凭据。",
    });
  }
  return (
    <>
      <a className="adm-link adm-narrow" href="/admin/clients">
        <ArrowLeft />
        全部应用
      </a>
      <Heading title="应用详情" />
      <section className="adm-card adm-summary adm-client-summary">
        <Tile icon={PanelTop} tone="info" />
        <div className="adm-label">
          <div className="adm-title-line">
            <h2>{title}</h2>
            <State item={item} />
          </div>
          <small>
            {item.application} / {item.environment}
          </small>
          <code>{item.id}</code>
        </div>
        {!editable && <p role="status">登记信息与策略不匹配，请核对配置。</p>}
        {editable && ready && !item.canEnable && (
          <p role="status">
            请核对客户端协议和凭据。严格登录还需有效的在线复核凭据，如已过期请轮换。
          </p>
        )}
        {item.application && (editable || item.enabled) && (
          <div className="adm-pair">
            {editable && (
              <Button
                variant="outline"
                disabled={refreshing || !ready}
                onClick={() => show("edit")}
              >
                <PenLine data-icon="inline-start" />
                编辑资料
              </Button>
            )}
            <Button
              variant={item.enabled ? "outline" : "default"}
              disabled={refreshing || (!item.canEnable && !item.enabled)}
              onClick={toggle}
            >
              {item.enabled ? "停用应用" : "启用应用"}
            </Button>
          </div>
        )}
      </section>
      <div className="adm-split adm-client-split">
        <div className="adm-stack">
          <section className="adm-card adm-connection">
            <div className="adm-between">
              <h2>连接配置</h2>
              {editable && (
                <button
                  className="adm-link"
                  type="button"
                  disabled={refreshing || !ready}
                  onClick={() => show("edit")}
                >
                  编辑配置
                </button>
              )}
            </div>
            <div className="adm-label">
              <strong>允许的回调地址</strong>
              {item.redirectUris.map((uri) => (
                <code key={uri} className="adm-uri">
                  <Link2 />
                  {uri}
                </code>
              ))}
            </div>
            <Details
              items={[["授权范围", <code key="scopes">{item.scopes?.join(" ") || "未配置"}</code>]]}
            />
            <p className="adm-note">应用只可请求此处列出的账户资料。用户仍需确认实际授权范围。</p>
          </section>
          <Integration item={item} issuer={apps.issuer} />
          <section className="adm-card">
            <div className="adm-between">
              <h2>访问策略</h2>
              <button type="button" className="adm-link" onClick={() => show("policy")}>
                核对策略
              </button>
            </div>
            <Policy item={item} groups={groups} />
          </section>
        </div>
        <div className="adm-stack">
          <section className="adm-card adm-credentials">
            <div className="adm-between">
              <h2>客户端凭据</h2>
              <button type="button" className="adm-link" onClick={() => show("receipt")}>
                交付记录
              </button>
            </div>
            <div className="adm-row">
              <Tile icon={Vault} tone={pending ? "warning" : "info"} />
              <div className="adm-label">
                <strong>{deliveryLabel(item)}</strong>
                <small>
                  {item.lastRotationAt ? `上次轮换 · ${when(item.lastRotationAt)}` : "暂无轮换记录"}
                </small>
              </div>
            </div>
            <p>
              {item.requiresReadback
                ? "交付结果待确认。请用原交付文件核对，勿重复签发。"
                : pending
                  ? "请通过受控命令交付凭据，再刷新状态。新凭据在交付完成后生效。"
                  : "轮换后，请由指定接收方通过受控渠道获取新凭据并更新应用。控制台不显示密钥。"}
            </p>
            {pending && item.operationId && (
              <div className="adm-label">
                <strong>
                  {item.requiresReadback ? "用原文件核对交付" : "在中心主机交付到私有目录"}
                </strong>
                <code>
                  npm run client:credentials -- {item.requiresReadback ? "reconcile" : "issue"}{" "}
                  {item.operationId} /absolute/private/client.json
                </code>
                <small>目录权限必须为 0700。签收后请刷新页面，核对交付状态。</small>
              </div>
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
        description="严格登录仅限指定权限组成员，须验证邮箱并启用一次性密码（TOTP）。应用还需在线复核每次管理请求。"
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

function ClientDirectory({
  apps,
  groups,
  retry,
}: {
  apps: Apps;
  groups?: Group[];
  retry: () => void;
}) {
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
      (status === "pending" && item.delivery !== "pending")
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
    if (params.has("status")) window.history.replaceState(null, "", "/admin/clients");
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
          <small>{deliveryLabel(item)}</small>
        </span>
        <ChevronRight />
      </button>
    );
  }
  return (
    <Screen page="clients">
      <Heading title="应用" mobile>
        <Button onClick={add}>
          <Plus data-icon="inline-start" />
          登记应用
        </Button>
      </Heading>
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
        <Loading retry={retry} skeleton={<TablePlaceholder kind="apps" />}>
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
                    <TableCell>
                      {item.group ? groupLabel(groups, item.group) : "有效账户"}
                    </TableCell>
                    <TableCell>{item.private ? "仅私有网络" : "不限网络"}</TableCell>
                    <TableCell>{item.requiresMfa ? "需要" : "不额外要求"}</TableCell>
                    <TableCell>{item.listed ? "显示" : "隐藏"}</TableCell>
                    <TableCell>
                      <State item={item} />
                    </TableCell>
                    <TableCell data-pending={item.delivery === "pending"}>
                      {deliveryLabel(item)}
                    </TableCell>
                    <TableCell>
                      <ChevronRight />
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          )}
        </Loading>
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
    </Screen>
  );
}
export function ApplicationList({ clientId }: { clientId?: string }) {
  const { revision } = useAdmin();
  const apps = useResource<Apps>("admin/clients", revision);
  const groups = useResource<{ items: Group[] }>("admin/groups", revision);
  const params = useSearchParams();
  const item = apps.data?.items.find((client) => client.id === clientId);
  if (!apps.data)
    return (
      <Screen page="clients">
        <Loading
          {...apps}
          skeleton={<ClientListSkeleton detail={!!clientId} catalog={params.has("catalog")} />}
        />
      </Screen>
    );
  if (!clientId && !params.has("catalog")) return <DirectoryList apps={apps.data} />;
  if (!clientId)
    return <ClientDirectory apps={apps.data} retry={apps.retry} groups={groups.data?.items} />;
  return (
    <Screen page="clients" title={item?.name ?? "应用详情"}>
      {item ? (
        <ClientPage item={item}>
          <ClientView
            key={`${item.id}.${item.version}`}
            refreshing={apps.refreshing}
            item={item}
            groups={groups.data?.items}
            apps={apps.data}
          />
        </ClientPage>
      ) : (
        <Nothing title="未找到此应用" />
      )}
    </Screen>
  );
}

function ClientListSkeleton({ detail, catalog }: { detail: boolean; catalog: boolean }) {
  const tab = useSearchParams().get("tab") ?? "overview";
  if (detail) return <ClientSkeleton tab={tab} />;
  if (catalog)
    return (
      <>
        <Heading title="应用" mobile />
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
