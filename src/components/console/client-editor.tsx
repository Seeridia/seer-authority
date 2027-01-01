"use client";

import { PanelsTopLeft } from "lucide-react";
import { type FormEvent, type Ref, useEffect, useImperativeHandle, useRef, useState } from "react";
import { AppMark } from "@/components/app-mark";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  Field,
  FieldDescription,
  FieldGroup,
  FieldLabel,
  FieldLegend,
  FieldSet,
} from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { type ClientGroup, clientGroupName, clientIdentity } from "./application-model";
import styles from "./client-editor.module.css";
import {
  type ClientDraft,
  clientChanges,
  clientDefaults,
  registrationIssue,
  registrationOptions,
} from "./client-form";
import { Choice, Details, Task } from "./common";
import { type AppConfig, type Apps, type Client, scopeNames } from "./model";
import { useAdmin } from "./proof";
import { type DiscardPrompt, useDraftGuard } from "./use-draft-guard";

type Conditions = Pick<AppConfig, "purpose" | "private" | "group" | "listed">;

export function Policy({ item, groups }: { item: Conditions; groups?: ClientGroup[] }) {
  return (
    <Details
      items={[
        ["账户要求", item.group ? clientGroupName(groups, item.group) : "账户已启用"],
        ["网络范围", item.private ? "仅私有网络" : "不限网络"],
        ["双重验证", item.purpose === "admin" ? "需要已验证邮箱和 TOTP" : "跟随账户设置"],
        ["个人中心", item.listed ? "显示" : "隐藏"],
      ]}
    />
  );
}

function Progress({ step }: { step: 1 | 2 | 3 }) {
  return (
    <div className={styles.progress}>
      <span>
        {step} / 3　·　{["登记信息", "登录要求", "确认登记"][step - 1]}
      </span>
      <div aria-hidden>
        {[1, 2, 3].map((i) => (
          <i key={i} data-active={step >= i} />
        ))}
      </div>
    </div>
  );
}

export function ClientEditor({
  registered,
  environmentDraft,
  available,
  clients,
  limits,
  groups,
  client,
  close,
  discardPrompt,
}: {
  registered?: (id: string) => void;
  environmentDraft?: ClientDraft;
  available: AppConfig[];
  clients: Client[];
  limits: Apps["registrationLimits"];
  groups?: ClientGroup[];
  client?: Client;
  close: () => void;
  discardPrompt?: Ref<DiscardPrompt | null>;
}) {
  const { confirm, actionPending } = useAdmin();
  const [review, setReview] = useState(false);
  const [issue, setIssue] = useState<{ field: string; message: string }>();
  const moved = useRef(false);
  const trigger = useRef<HTMLElement | null>(null);
  const form = useRef<HTMLFormElement>(null);
  const [discard, askDiscard] = useState<{ confirm: () => void }>();
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    const first = document.getElementById(review ? "app-policy" : "app-name");
    if (first && !first.matches(":disabled")) first.focus();
    else form.current?.focus();
  }, [review]);
  const [presetKey, selectPreset] = useState(
    environmentDraft?.application ?? (client?.managed ? "" : (client?.application ?? "")),
  );
  const [initial] = useState<ClientDraft>(() => environmentDraft ?? clientDefaults(limits, client));
  const [draft, save] = useState(initial);
  const [custom, rememberCustom] = useState(initial);
  const { application, environment, name, uri, scopes, group, purpose, listed } = draft;
  const icon = client?.iconPixels ?? draft.iconPixels;
  const options = registrationOptions(clients, available, limits, client);
  const { presets } = options;
  const preset = available.find((item) => item.application === presetKey);
  const strict = purpose === "admin";
  const known = new Set(
    clients.flatMap((item) => (item.application && item.managed ? [item.application] : [])),
  );
  const patch = (value: Partial<typeof draft>) => {
    setIssue(undefined);
    save({ ...draft, ...value });
  };
  const dirty =
    JSON.stringify(draft) !== JSON.stringify(initial) ||
    (!!preset && JSON.stringify(custom) !== JSON.stringify(initial));
  useDraftGuard(dirty);
  useImperativeHandle<DiscardPrompt | null, DiscardPrompt | null>(
    discardPrompt,
    () => (dirty ? (confirm: () => void) => askDiscard({ confirm }) : null),
    [dirty],
  );
  function cancel() {
    if (dirty) askDiscard({ confirm: close });
    else close();
  }
  function problem(field: string, message: string) {
    const next = document.getElementById(field);
    const target =
      next && !next.matches(":disabled") ? next : document.getElementById("app-preset");
    setIssue({ field: target?.id ?? "", message });
    (target ?? form.current)?.focus();
  }
  function feedback(id: string) {
    return issue?.field === id
      ? { "aria-invalid": true as const, "aria-describedby": "client-field-error" }
      : {};
  }
  function errorAt(id: string) {
    return (
      issue?.field === id && (
        <p role="alert" className={styles.error} id="client-field-error">
          {issue.message}
        </p>
      )
    );
  }
  function submit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (actionPending) return;
    const issue = registrationIssue(draft, options, limits, client, preset);
    if (issue) {
      if (review) {
        setReview(false);
        requestAnimationFrame(() => problem(issue.field, issue.message));
      } else problem(issue.field, issue.message);
      return;
    }
    if (!client && !review) {
      moved.current = true;
      setReview(true);
      return;
    }
    if (strict && !group) return problem("app-group", "请选择允许访问的权限组。");
    const body = clientChanges(draft, limits, client, preset);
    if (!Object.keys(body).length)
      return setIssue({ field: "", message: "配置没有变化，无需保存。" });
    confirm({
      title: client ? "更新应用配置？" : "确认登记信息",
      verificationTarget: client
        ? clientIdentity(client)
        : `${name.trim()} · ${application} / ${environment}`,
      summary: client
        ? "保存会撤销此客户端的现有授权，用户需重新授权。请核对回调地址和授权范围。"
        : "新客户端默认停用，交付凭据后才能启用。初始策略拒绝所有访问，请在启用前发布访问策略。",
      review: (
        <div className={styles.review}>
          {!client && <Progress step={3} />}
          <Details
            items={[
              [
                "显示名称",
                draft.iconPixels ? (
                  <span key="brand" className={styles.brand}>
                    <AppMark pixels={draft.iconPixels} size={20} />
                    {name.trim()}
                  </span>
                ) : (
                  name.trim()
                ),
              ],
              ["应用 / 环境", `${application} / ${environment}`],
              ["回调地址", <code key="uri">{uri}</code>],
              [
                "准入条件",
                [
                  strict && group
                    ? `严格 · ${clientGroupName(groups, group)} · 已验证邮箱和 TOTP`
                    : "普通登录",
                  draft.private ? "仅私有网络" : "不限网络",
                ].join(" · "),
              ],
              ["个人中心", listed ? "显示" : "隐藏"],
              ["授权范围", scopes.join(" ")],
            ]}
          />
        </div>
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
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) cancel();
      }}
    >
      <DialogContent
        className={`adm-dialog ${styles.dialog}`}
        finalFocus={() => trigger.current}
        initialFocus={() => {
          trigger.current =
            document.activeElement instanceof HTMLElement ? document.activeElement : null;
          return true;
        }}
      >
        <DialogHeader>
          {!client && <Progress step={review ? 2 : 1} />}
          <DialogTitle>
            {client
              ? "编辑配置"
              : review
                ? limits
                  ? "核对登录要求"
                  : "登录要求与授权范围"
                : environmentDraft
                  ? "登记新环境"
                  : "登记应用"}
          </DialogTitle>
          {(client || review) && (
            <DialogDescription>
              {client
                ? `${application} / ${environment} · 配置版本 v${client.version}`
                : `${name} · ${environment}`}
            </DialogDescription>
          )}
        </DialogHeader>
        <form
          onSubmit={submit}
          noValidate
          className={`adm-form ${styles.editor}`}
          ref={form}
          tabIndex={-1}
          aria-label={client ? "编辑配置" : review ? "登录要求与授权范围" : "登记信息"}
        >
          {!review && (
            <FieldGroup>
              {!client && (
                <>
                  {!environmentDraft && (presets.length > 0 || preset) && (
                    <Field>
                      <FieldLabel htmlFor="app-preset">登记方式</FieldLabel>
                      <Choice
                        id="app-preset"
                        {...feedback("app-preset")}
                        label="登记方式"
                        value={preset?.application ?? ""}
                        items={{
                          "": "自定义 OIDC 客户端",
                          ...Object.fromEntries(presets.map((row) => [row.application, row.name])),
                        }}
                        onChange={(e) => {
                          const selected = presets.find(
                            (row) => row.application === e.target.value,
                          );
                          if (!preset) rememberCustom(draft);
                          selectPreset(e.target.value);
                          setIssue(undefined);
                          save(selected ? clientDefaults(limits, undefined, selected) : custom);
                        }}
                      />
                      {errorAt("app-preset")}
                    </Field>
                  )}
                  <div className={styles.pair}>
                    {!preset && !environmentDraft && (
                      <Field>
                        <FieldLabel htmlFor="app-key">应用标识</FieldLabel>
                        <Input
                          required
                          id="app-key"
                          {...feedback("app-key")}
                          list={limits ? undefined : "known-apps"}
                          maxLength={63}
                          value={application}
                          autoCapitalize="none"
                          spellCheck={false}
                          placeholder="blog"
                          onChange={(e) => patch({ application: e.target.value })}
                        />
                        <datalist id="known-apps">
                          {Array.from(known, (key) => (
                            <option key={key} value={key} />
                          ))}
                        </datalist>
                        {errorAt("app-key")}
                      </Field>
                    )}
                    {(preset || environmentDraft) && (
                      <Field>
                        <FieldLabel htmlFor="app-key">应用标识</FieldLabel>
                        <Input id="app-key" value={application} disabled />
                      </Field>
                    )}
                    <Field>
                      <FieldLabel htmlFor="app-environment">环境</FieldLabel>
                      <Input
                        required
                        id="app-environment"
                        {...feedback("app-environment")}
                        disabled={!!limits}
                        placeholder="如 staging"
                        autoCapitalize="none"
                        spellCheck={false}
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
                      {errorAt("app-environment")}
                    </Field>
                  </div>
                  {environmentDraft ? (
                    <FieldDescription>
                      请为新环境选择独立的回调地址。
                      {preset
                        ? "登录要求与授权范围由部署预设指定。"
                        : "下一步请单独设置登录要求和授权范围。"}
                    </FieldDescription>
                  ) : limits ? (
                    <FieldDescription>
                      每个应用标识只能登记一次。自定义应用使用固定的登录要求，登记时需要验证身份。
                    </FieldDescription>
                  ) : (
                    !preset &&
                    known.has(application) && (
                      <FieldDescription>
                        此标识已登记。不同环境可以共用标识，须使用独立的回调地址。
                      </FieldDescription>
                    )
                  )}
                </>
              )}
              <Field>
                <FieldLabel htmlFor="app-name">显示名称</FieldLabel>
                <div className={styles.name}>
                  {icon ? <AppMark pixels={icon} size={18} /> : <PanelsTopLeft aria-hidden />}
                  <Input
                    required
                    id="app-name"
                    {...feedback("app-name")}
                    maxLength={60}
                    name="name"
                    placeholder="Blog"
                    value={name}
                    onChange={(e) => patch({ name: e.target.value })}
                  />
                </div>
                {errorAt("app-name")}
              </Field>
              <Field>
                <FieldLabel htmlFor="app-url">授权回调</FieldLabel>
                {preset ? (
                  <Choice
                    label="授权回调"
                    id="app-url"
                    {...feedback("app-url")}
                    required
                    value={uri}
                    items={Object.fromEntries(
                      preset.callbacks
                        .filter((url) => !options.occupied.has(url))
                        .map((url) => [url, url]),
                    )}
                    onChange={(e) => patch({ uri: e.target.value })}
                  />
                ) : (
                  <Input
                    id="app-url"
                    {...feedback("app-url")}
                    required
                    maxLength={512}
                    inputMode="url"
                    autoCapitalize="none"
                    placeholder="https://app.example.test/auth/callback"
                    value={uri}
                    onChange={(e) => patch({ uri: e.target.value })}
                  />
                )}
                {errorAt("app-url")}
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
                  <FieldLabel htmlFor="app-policy">登录要求</FieldLabel>
                  <Choice
                    label="登录要求"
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
                      : "双重验证按账户设置执行。应用的访问策略决定谁能进入。"}
                  </FieldDescription>
                </Field>
                {strict && (
                  <Field>
                    <FieldLabel htmlFor="app-group">指定权限组</FieldLabel>
                    <Choice
                      id="app-group"
                      {...feedback("app-group")}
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
                    {errorAt("app-group")}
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
          {errorAt("")}
          <DialogFooter>
            <Button
              type="button"
              variant="ghost"
              onClick={() => {
                setIssue(undefined);
                if (review) {
                  moved.current = true;
                  setReview(false);
                } else cancel();
              }}
            >
              {review ? "返回" : "取消"}
            </Button>
            <Button disabled={actionPending} type="submit">
              {client ? "核对配置" : review ? "核对登记信息" : "下一步"}
            </Button>
          </DialogFooter>
        </form>
        <Task
          open={!!discard}
          close={() => askDiscard(undefined)}
          title="放弃此次修改？"
          description="已填写的内容还没有保存。"
        >
          <DialogFooter>
            <Button variant="outline" onClick={() => askDiscard(undefined)}>
              继续填写
            </Button>
            <Button variant="destructive" onClick={discard?.confirm}>
              放弃修改
            </Button>
          </DialogFooter>
        </Task>
      </DialogContent>
    </Dialog>
  );
}
