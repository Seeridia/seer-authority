"use client";

import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { DialogFooter } from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { appKey, exactCallback } from "@/server/admin/client-input";
import { Choice, Details, Task } from "./common";
import {
  type AppConfig,
  type Apps,
  type Client,
  type Group,
  groupLabel,
  scopeNames,
} from "./model";
import { useAdmin } from "./proof";

type Conditions = Pick<AppConfig, "purpose" | "private" | "group" | "listed">;

export function Policy({ item, groups }: { item: Conditions; groups?: Group[] }) {
  return (
    <Details
      items={[
        ["访问资格", item.group ? groupLabel(groups, item.group) : "有效账户"],
        ["网络范围", item.private ? "仅私有网络" : "不限网络"],
        ["双重验证", item.purpose === "admin" ? "需要已验证邮箱和 TOTP" : "跟随账户设置"],
        ["个人中心", item.listed ? "显示" : "隐藏"],
      ]}
    />
  );
}

function defaults(limits: Apps["registrationLimits"], client?: Client, preset?: AppConfig) {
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

export function ClientEditor({
  registered,
  available,
  clients,
  limits,
  groups,
  client,
  close,
}: {
  registered?: (id: string) => void;
  available: AppConfig[];
  clients: Client[];
  limits: Apps["registrationLimits"];
  groups?: Group[];
  client?: Client;
  close: () => void;
}) {
  const { confirm } = useAdmin();
  const [review, setReview] = useState(false);
  const [error, setError] = useState("");
  const [presetKey, selectPreset] = useState(client?.managed ? "" : (client?.application ?? ""));
  const [draft, save] = useState(() => defaults(limits, client));
  const { application, environment, name, uri, scopes, group, purpose, listed } = draft;
  const preset = available.find((item) => item.application === presetKey);
  const strict = purpose === "admin";
  const policy = { group, purpose, listed, private: draft.private };
  const policyChanged =
    !client ||
    client.group !== group ||
    client.purpose !== purpose ||
    client.private !== draft.private ||
    client.listed !== listed;
  const changedScopes =
    client?.scopes?.length !== scopes.length || scopes.some((s) => !client?.scopes?.includes(s));
  const known = new Set(
    clients.flatMap((item) => (item.application && item.managed ? [item.application] : [])),
  );
  const inUse = (url: string) =>
    clients.some((item) => item.id !== client?.id && item.redirectUris.includes(url));
  const taken = (key: string) => clients.some((item) => item.application === key);
  const presets = available.filter(
    (item) => (!limits || !taken(item.application)) && item.callbacks.some((url) => !inUse(url)),
  );
  const reserved = (url: string) => available.some((item) => item.callbacks.includes(url));
  const patch = (value: Partial<typeof draft>) => save({ ...draft, ...value });

  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!appKey.test(application) || !appKey.test(environment))
      return setError("应用标识和环境都须以小写字母开头，只能用小写字母、数字和连字符。");
    if (limits && !client && taken(application))
      return setError("此应用标识已登记，请换一个标识。");
    if (!preset && available.some((item) => item.application === application))
      return setError("该标识已为预设应用保留。请选择有可用回调地址的预设应用，或换一个标识。");
    if (!name.trim()) return setError("请输入显示名称。");
    if (!exactCallback(uri))
      return setError("请填写完整的 HTTPS 回调地址，去掉通配符、查询参数、片段和转义字符。");
    if (inUse(uri)) return setError("此回调地址已被其他客户端使用，请换一个地址。");
    if (preset ? !preset.callbacks.includes(uri) : reserved(uri))
      return setError("回调地址与预设不符。请选择对应的预设地址，或改用未被预设占用的地址。");
    if (!client && !review) {
      setReview(true);
      return;
    }
    if (strict && !group) return setError("请选择允许访问的权限组。");
    const body = {
      ...(!client && { application, environment }),
      ...(client?.name !== name.trim() && { name: name.trim() }),
      ...(client?.redirectUris[0] !== uri && { redirectUris: [uri] }),
      ...(changedScopes && { scopes }),
      ...(!limits && !preset && policyChanged && { policy }),
    };
    if (!Object.keys(body).length) return setError("配置没有变化，无需保存。");
    confirm({
      title: client ? "更新应用配置？" : "确认登记信息",
      summary: client
        ? "保存会撤销此客户端的现有授权，用户需重新授权。请核对回调地址和授权范围。"
        : "新客户端默认停用，交付凭据后才能启用。初始策略拒绝所有访问，请在启用前发布访问策略。",
      review: (
        <Details
          items={[
            ["显示名称", name.trim()],
            ["应用 / 环境", `${application} / ${environment}`],
            ["回调地址", <code key="uri">{uri}</code>],
            [
              "准入条件",
              [
                strict && group
                  ? `严格 · ${groupLabel(groups, group)} · 已验证邮箱和 TOTP`
                  : "普通登录",
                draft.private ? "仅私有网络" : "不限网络",
              ].join(" · "),
            ],
            ["个人中心", listed ? "显示" : "隐藏"],
            ["授权范围", scopes.join(" ")],
          ]}
        />
      ),
      path: client ? `clients/${client.id}` : "clients",
      method: client ? "PATCH" : "POST",
      version: client?.version,
      body,
      accept: client ? "更新配置" : "登记应用",
      back: "返回修改",
      success: client ? "应用配置已更新。" : "客户端已登记，当前停用。",
      after: (result) => {
        close();
        if (result.clientId) registered?.(result.clientId);
      },
    });
  }
  return (
    <Task
      open
      close={close}
      title={client ? "编辑配置" : review ? (limits ? "核对准入条件" : "设置访问策略") : "登记应用"}
      description={
        client
          ? limits
            ? `${application} / ${environment} · 修改回调地址或授权范围需重新验证身份。`
            : `${application} / ${environment} · 修改回调地址、授权范围、准入条件或入口显示设置需重新验证身份。`
          : review
            ? `${name} · ${environment}`
            : limits
              ? "每个应用标识只能登记一次。自定义应用使用固定的准入条件，登记时需重新验证身份。"
              : "自定义应用可用同一标识登记多个环境。每个客户端都需独立的回调地址和凭据。"
      }
    >
      <form onSubmit={submit} className="adm-form" onChange={() => setError("")}>
        {!review && (
          <FieldGroup>
            {!client && (
              <>
                {presets.length > 0 && (
                  <Field>
                    <FieldLabel htmlFor="app-preset">登记方式</FieldLabel>
                    <Choice
                      id="app-preset"
                      label="登记方式"
                      value={preset?.application ?? ""}
                      items={{
                        "": "自定义 OIDC 客户端",
                        ...Object.fromEntries(presets.map((row) => [row.application, row.name])),
                      }}
                      onChange={(e) => {
                        const selected = available.find(
                          (row) => row.application === e.target.value,
                        );
                        selectPreset(e.target.value);
                        const next = defaults(limits, undefined, selected);
                        save({
                          ...next,
                          uri: selected?.callbacks.find((url) => !inUse(url)) ?? "",
                        });
                      }}
                    />
                  </Field>
                )}
                {!preset && (
                  <Field>
                    <FieldLabel htmlFor="app-key">应用标识</FieldLabel>
                    <Input
                      required
                      id="app-key"
                      list={limits ? undefined : "known-apps"}
                      maxLength={63}
                      value={application}
                      placeholder="project"
                      onChange={(e) => patch({ application: e.target.value })}
                    />
                    <datalist id="known-apps">
                      {Array.from(known, (key) => (
                        <option key={key} value={key} />
                      ))}
                    </datalist>
                    <FieldDescription>
                      {limits
                        ? "请输入未登记的应用标识。"
                        : "为已有应用添加客户端时，请复用该应用的标识。"}
                    </FieldDescription>
                  </Field>
                )}
                <Field>
                  <FieldLabel htmlFor="app-environment">环境</FieldLabel>
                  <Input
                    required
                    id="app-environment"
                    disabled={!!limits}
                    list="app-environments"
                    maxLength={63}
                    value={environment}
                    onChange={(e) => patch({ environment: e.target.value })}
                  />
                  <datalist id="app-environments">
                    {["production", "staging", "development"].map((value) => (
                      <option key={value} value={value} />
                    ))}
                  </datalist>
                </Field>
              </>
            )}
            <Field>
              <FieldLabel htmlFor="app-name">显示名称</FieldLabel>
              <Input
                required
                id="app-name"
                maxLength={60}
                name="name"
                value={name}
                onChange={(e) => patch({ name: e.target.value })}
              />
            </Field>
            <Field>
              <FieldLabel htmlFor="app-url">授权回调</FieldLabel>
              {preset ? (
                <Choice
                  label="授权回调"
                  id="app-url"
                  required
                  value={uri}
                  items={Object.fromEntries(
                    preset.callbacks.filter((url) => !inUse(url)).map((url) => [url, url]),
                  )}
                  onChange={(e) => patch({ uri: e.target.value })}
                />
              ) : (
                <Input
                  id="app-url"
                  required
                  maxLength={512}
                  inputMode="url"
                  autoCapitalize="none"
                  placeholder="https://app.example.test/auth/callback"
                  value={uri}
                  onChange={(e) => patch({ uri: e.target.value })}
                />
              )}
              <FieldDescription>
                {preset ? uri : "填写精确的 HTTPS 地址。SEER SDK 默认回调路径为 /auth/callback。"}
              </FieldDescription>
            </Field>
          </FieldGroup>
        )}
        {(client || review) &&
          (preset ? (
            <>
              <Policy item={preset} groups={groups} />
              <Details items={[["预设授权范围", preset.scopes.join(" ")]]} />
            </>
          ) : (
            <FieldGroup>
              <Field>
                <FieldLabel htmlFor="app-policy">访问策略</FieldLabel>
                <Choice
                  label="访问策略"
                  id="app-policy"
                  value={purpose}
                  disabled={!!limits || client?.purpose === "admin"}
                  items={{ reader: "普通登录", admin: "严格登录" }}
                  onChange={(e) => {
                    const admin = e.target.value === "admin";
                    patch({
                      purpose: admin ? "admin" : "reader",
                      private: admin || !!client?.private,
                      group: null,
                      scopes: scopes.filter((scope) => scope !== "groups"),
                    });
                  }}
                />
                <FieldDescription>
                  {strict
                    ? "仅限指定权限组成员。须验证邮箱并启用一次性密码（TOTP）。保存后不能改回普通登录。"
                    : "双重验证按账户设置执行。访问资格由应用策略决定。"}
                </FieldDescription>
              </Field>
              {strict && (
                <Field>
                  <FieldLabel htmlFor="app-group">指定权限组</FieldLabel>
                  <Choice
                    id="app-group"
                    disabled={!!limits}
                    label="指定权限组"
                    value={group ?? ""}
                    required
                    items={{
                      "": "请选择权限组",
                      ...Object.fromEntries(
                        (groups ?? []).map((g) => [g.key, `${g.name} (${g.key})`]),
                      ),
                    }}
                    onChange={(e) => patch({ group: e.target.value || null })}
                  />
                  {!groups?.length && (
                    <a className="adm-link" href="/admin/groups">
                      先创建权限组
                    </a>
                  )}
                </Field>
              )}
              <Field orientation="horizontal">
                <Checkbox
                  id="app-private"
                  checked={draft.private}
                  disabled={!!limits || client?.private}
                  onCheckedChange={(checked) => patch({ private: checked })}
                />
                <FieldLabel htmlFor="app-private">
                  仅限私有网络访问{!limits && "（保存此限制后无法取消）"}
                </FieldLabel>
              </Field>
              <Field orientation="horizontal">
                <Checkbox
                  id="app-listed"
                  disabled={!!limits}
                  checked={listed}
                  onCheckedChange={(checked) => patch({ listed: checked })}
                />
                <FieldLabel htmlFor="app-listed">在个人中心显示站点入口</FieldLabel>
              </Field>
              <FieldSet>
                <FieldLegend variant="label">授权范围</FieldLegend>
                <FieldDescription>
                  openid 必选，只共享账户标识。需要姓名时选 profile，需要已验证邮箱时选 email。
                </FieldDescription>
                {Object.entries(scopeNames)
                  .filter(([key]) => key !== "groups" || (!limits && strict))
                  .map(([key, label]) => (
                    <Field key={key} orientation="horizontal">
                      <Checkbox
                        id={`app-scope-${key}`}
                        checked={scopes.includes(key)}
                        disabled={key === "openid"}
                        onCheckedChange={(checked) =>
                          patch({
                            scopes: checked ? [...scopes, key] : scopes.filter((s) => s !== key),
                          })
                        }
                      />
                      <FieldLabel htmlFor={`app-scope-${key}`}>
                        {key === "groups" ? "仅指定权限组" : label} <code>{key}</code>
                      </FieldLabel>
                    </Field>
                  ))}
              </FieldSet>
            </FieldGroup>
          ))}
        {error && <p role="status">{error}</p>}
        {!client && <p className="adm-step">{review ? "2 / 3　准入条件" : "1 / 3　登记信息"}</p>}
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            onClick={() => {
              setError("");
              if (review) setReview(false);
              else close();
            }}
          >
            {review ? "返回" : "取消"}
          </Button>
          <Button type="submit">{client ? "核对配置" : review ? "核对登记信息" : "下一步"}</Button>
        </DialogFooter>
      </form>
    </Task>
  );
}
