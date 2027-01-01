import { appKey, exactCallback } from "@/server/admin/client-input";
import type { AppConfig, Apps, Client } from "./model";

type Limits = Apps["registrationLimits"];

export function clientDefaults(limits: Limits, client?: Client, preset?: AppConfig) {
  const source = client ?? preset;
  const policy = source ?? limits?.policy;
  return {
    application: source?.application ?? "",
    environment: client?.environment ?? limits?.environment ?? "production",
    name: source?.name ?? "",
    uri: client?.redirectUris[0] ?? preset?.callbacks[0] ?? "",
    scopes: source?.scopes ?? ["openid"],
    purpose: policy?.purpose ?? "reader",
    group: policy?.group ?? null,
    private: policy?.private ?? false,
    listed: policy?.listed ?? false,
  };
}

export type ClientDraft = ReturnType<typeof clientDefaults> & { iconPixels?: string };

export function environmentOptions(
  source: Client,
  { items, catalog, registrationLimits }: Pick<Apps, "items" | "catalog" | "registrationLimits">,
) {
  const others = items.filter(
    (item) =>
      source.application && source.application === item.application && item.id !== source.id,
  );
  const preset = !source.managed
    ? registrationOptions(items, catalog, registrationLimits).presets.find(
        (p) => p.application === source.application,
      )
    : undefined;
  let blocked: string | undefined;
  if (!source.application || !source.configured) blocked = "请先核对当前环境的登记配置。";
  else if (registrationLimits) blocked = "此站点限制应用登记，每个应用标识只能登记一次。";
  else if (!source.managed && !preset) blocked = "预设中没有可用的回调地址。请联系部署者添加。";
  return { others, preset, blocked };
}

// A new client always starts from registration defaults, never from the source's access policy.
export function newEnvironment(
  source: Client,
  copy: { name: boolean; icon: boolean },
  preset?: AppConfig,
): ClientDraft {
  return {
    ...clientDefaults(undefined, undefined, preset),
    application: source.application ?? "",
    environment: "",
    name: copy.name ? (source.name ?? "") : "",
    ...(!preset && copy.icon && source.iconPixels && { iconPixels: source.iconPixels }),
  };
}

export function registrationOptions(
  clients: Client[],
  available: AppConfig[],
  limits: Limits,
  client?: Client,
) {
  const taken = new Set(clients.map((item) => item.application));
  const occupied = new Set(
    clients.flatMap((item) => (item.id === client?.id ? [] : item.redirectUris)),
  );
  const presets = available
    .filter(
      (item) => !limits || item.application === client?.application || !taken.has(item.application),
    )
    .map((item) => ({ ...item, callbacks: item.callbacks.filter((url) => !occupied.has(url)) }))
    .filter((item) => item.callbacks.length);
  return { presets, taken, occupied, available };
}

export function registrationIssue(
  draft: ClientDraft,
  options: ReturnType<typeof registrationOptions>,
  limits: Limits,
  client?: Client,
  preset?: AppConfig,
) {
  const { application, environment, name, uri } = draft;
  if (!appKey.test(application) || !appKey.test(environment))
    return {
      field: !appKey.test(application) ? "app-key" : "app-environment",
      message: "请以小写字母开头，只使用小写字母、数字和连字符。",
    };
  if (limits && !client && options.taken.has(application))
    return { field: "app-key", message: "此应用标识已登记，请换一个标识。" };
  if (!preset && options.available.some((item) => item.application === application))
    return {
      field: "app-key",
      message: "此标识已为预设应用保留。请选择对应的登记方式或换一个标识。",
    };
  if (!name.trim()) return { field: "app-name", message: "请输入显示名称。" };
  if (/\p{C}/u.test(name.trim()))
    return { field: "app-name", message: "请移除名称里的不可见字符。" };
  if (!exactCallback(uri))
    return {
      field: "app-url",
      message: "请填写完整的 HTTPS 回调地址，去掉通配符、查询参数、片段和转义字符。",
    };
  if (options.occupied.has(uri))
    return { field: "app-url", message: "此回调地址已被其他客户端使用，请换一个地址。" };
  if (
    preset
      ? !preset.callbacks.includes(uri)
      : options.available.some((item) => item.callbacks.includes(uri))
  )
    return {
      field: "app-url",
      message: "回调地址与预设不符。请选择对应的预设地址，或改用未被预设占用的地址。",
    };
}

export function clientChanges(
  draft: ClientDraft,
  limits: Limits,
  client?: Client,
  preset?: AppConfig,
) {
  const { application, environment, name, uri, scopes, group, purpose, listed } = draft;
  const policyChanged =
    !client ||
    client.group !== group ||
    client.purpose !== purpose ||
    client.private !== draft.private ||
    client.listed !== listed;
  const changedScopes =
    client?.scopes?.length !== scopes.length || scopes.some((s) => !client?.scopes?.includes(s));
  return {
    ...(!client && { application, environment: limits?.environment ?? environment }),
    ...(client?.name !== name.trim() && { name: name.trim() }),
    ...(!client && !preset && !limits && draft.iconPixels && { iconPixels: draft.iconPixels }),
    ...(client?.redirectUris[0] !== uri && { redirectUris: [uri] }),
    ...(changedScopes && { scopes }),
    ...(!limits &&
      !preset &&
      policyChanged && { policy: { group, purpose, listed, private: draft.private } }),
  };
}
