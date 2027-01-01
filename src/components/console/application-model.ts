import { type Application, type Book, effective, policyMinutes } from "@/lib/policy";
import type { Client, Group } from "./model";
import { hasAccessPath } from "./policy-draft";

export type ClientGroup = Pick<Group, "key" | "name">;
export function clientIdentity({ environment, id }: Client) {
  return `${environment} · 客户端 ID ${id}`;
}

export function clientGroupName(groups: ClientGroup[] | undefined, key: string) {
  return groups?.find((group) => group.key === key)?.name ?? key;
}

export function deliveryStatus(item: Client): { label: string; issue?: string; rotate?: boolean } {
  switch (item.credentialIssue) {
    case "approval_expired":
      return {
        label: "审批已过期",
        issue: "交付审批已过期。请先核对交付记录，再由运维人员终止本次交付并重新申请。",
      };
    case "approval_changed":
      return {
        label: "审批已失效",
        issue: "应用或审批人的权限已变更。请核对交付记录，终止本次交付后重新申请。",
      };
    case "registration_changed":
      return {
        label: "登记配置待核对",
        issue: "应用登记与受限清单不一致。请让部署者核对清单，恢复匹配后刷新交付状态。",
      };
    case "service_unavailable":
      return {
        label: "服务凭据不可用",
        issue: "严格登录需要有效的服务凭据。请轮换凭据，交付后重新检查。",
        rotate: true,
      };
  }
  if (item.requiresReadback)
    return { label: "待核实", issue: "交付结果待核实。请用原文件核对，勿重复签发。" };
  if (item.delivery === "pending" && !item.configured)
    return {
      label: "待交付",
      issue: "登记信息与当前配置不一致。请与部署者核对应用和回调地址，再继续交付。",
    };
  if (item.delivery === "pending")
    return {
      label: "待交付",
      issue: item.enabled
        ? "新凭据待交付。交付完成前不会替换当前凭据。"
        : "凭据尚未交付。交付后才能发布策略和启用应用。",
    };
  if (item.delivery === "external")
    return item.managed || item.credentialIssue === "delivery_abandoned"
      ? { label: "待重新申请", issue: "请重新申请轮换凭据，完成交付后再启用应用。", rotate: true }
      : { label: "外部管理" };
  return { label: "已交付" };
}

export const clientTabs = {
  overview: "概览",
  access: "访问控制",
  security: "登录与安全",
  config: "接入配置",
  members: "用户与会话",
  logs: "日志",
};
export type ClientTab = keyof typeof clientTabs;
export function clientTab(value: string | null): ClientTab {
  return value && Object.hasOwn(clientTabs, value) ? (value as ClientTab) : "overview";
}

// Only configuration needs the preset catalog, registration limits and other callbacks.
export function applicationReads(id: string | undefined, tab: ClientTab, catalog: boolean) {
  const detail = id && (tab === "overview" || tab === "logs");
  return {
    clients: !id || tab === "config" ? "admin/clients" : null,
    client: detail ? `admin/clients/${encodeURIComponent(id)}` : null,
    policies: (id ? tab !== "logs" : !catalog) ? "admin/policies" : null,
    groups: !id && catalog ? "admin/groups" : null,
  };
}

export const directoryFilters = {
  all: "全部",
  enabled: "已启用",
  disabled: "未启用",
  pending: "待交付",
};
export type DirectoryFilter = keyof typeof directoryFilters;
export function directoryFilter(value: string | null): DirectoryFilter {
  return value && Object.hasOwn(directoryFilters, value) ? (value as DirectoryFilter) : "all";
}

export function directoryResults(
  apps: Application[],
  clients: Client[],
  term: string,
  filter: DirectoryFilter,
) {
  const byId = new Map(clients.map((client) => [client.id, client]));
  const query = term.trim().toLowerCase();
  const counts = { all: 0, enabled: 0, disabled: 0, pending: 0 };
  const rows = [];
  for (const app of apps) {
    const client = byId.get(app.id);
    if (
      query &&
      ![app.name, app.id, client?.application, client?.environment].some((value) =>
        value?.toLowerCase().includes(query),
      )
    )
      continue;
    const status = app.enabled ? "enabled" : "disabled";
    const pending = client?.requiresReadback || client?.delivery === "pending";
    counts.all++;
    counts[status]++;
    if (pending) counts.pending++;
    if (filter === "all" || filter === status || (filter === "pending" && pending))
      rows.push({ app, client });
  }
  return { counts, rows };
}

export function applicationScope(book: Book, app: Application, groups: ClientGroup[]) {
  const binding = effective(book, app);
  const rule =
    binding.order.length === 1 ? book.rules.find((r) => r.id === binding.order[0]) : undefined;
  const target = rule?.include[0];
  const group =
    rule?.effect === "allow" &&
    !rule.require.length &&
    !rule.exclude.length &&
    !binding.fallback &&
    rule.include.length === 1 &&
    target?.startsWith("group:")
      ? target.slice(6)
      : undefined;
  const scope = !hasAccessPath(book, app)
    ? binding.order.length
      ? "无人可访问"
      : "未配置 · 默认拒绝"
    : group && (!app.managed || group === app.group)
      ? clientGroupName(groups, group)
      : binding.order.length
        ? `${binding.order.length} 条策略`
        : binding.registeredGroup && app.group
          ? clientGroupName(groups, app.group)
          : "默认允许";
  return {
    scope: [scope, app.private || binding.privateNetwork ? "私网" : ""].filter(Boolean).join(" · "),
    minutes: policyMinutes(app, binding),
    // Client records don't declare a specific SDK or gateway. Only report registered capabilities.
    method: binding.origins.length ? "同页登录" : "OIDC",
  };
}
