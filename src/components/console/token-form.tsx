"use client";
import { ChevronDown, ChevronRight, Settings2, ShieldCheck } from "lucide-react";
import { type FormEvent, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Textarea } from "@/components/ui/textarea";
import { explain, Notice } from "@/components/workspace";
import {
  allScopes,
  applicable,
  appScopes,
  presetName,
  presets,
  type Scope,
  scopeNames,
  type TokenConfig,
  type TokenList,
  type TokenView,
} from "@/lib/management";
import { Details, Task } from "./common";
import { distinctLabel } from "./model";
import { useAdmin } from "./proof";
import { audience, type Issued, labels, reviewEdit } from "./token-model";
import { displayDate } from "./token-shared";

const descriptions = {
  read: "查看应用、用户、权限组和访问策略。",
  apps: "管理应用配置、回调地址和接入来源。访问策略仅可查看。",
  full: "可更改管理员角色、管理权限组、发布访问策略和删除已停用的应用等。",
};
const permissions = ["read", "apps", "full"] as const;
function dateAfter(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return displayDate(d.toISOString());
}
function toggle<T>(ids: T[], id: T, add: boolean) {
  return add ? [...ids, id] : ids.filter((v) => v !== id);
}
function isReadOnly(scopes: Scope[]) {
  return scopes.every((scope) => scope.endsWith(":read"));
}
function ExecutionMode({
  id,
  readOnly,
  mode,
  onChange,
}: {
  id: string;
  readOnly: boolean;
  mode: TokenConfig["mode"];
  onChange: (mode: TokenConfig["mode"]) => void;
}) {
  return (
    <label htmlFor={id} className={readOnly ? "pat-desktop" : undefined}>
      执行方式
      <NativeSelect
        id={id}
        disabled={readOnly}
        value={readOnly ? "confirm" : mode}
        onChange={(e) => onChange(e.target.value === "automatic" ? "automatic" : "confirm")}
      >
        <option value="confirm">每次写入都需确认</option>
        <option value="automatic">自动执行（部分需确认）</option>
      </NativeSelect>
    </label>
  );
}
function ScopePicker({
  initial,
  mode,
  apps,
  restricted,
  onSave,
  onCancel,
}: {
  initial: Scope[];
  mode: TokenConfig["mode"];
  apps: string;
  restricted: boolean;
  onSave: (s: Scope[], mode: TokenConfig["mode"]) => void;
  onCancel: () => void;
}) {
  const [selected, set] = useState(initial);
  const [execution, setExecution] = useState(mode);
  return (
    <Task open close={onCancel} title="自定义权限" description={apps + "。未勾选的操作将被拒绝。"}>
      <div className="pat-scopes">
        {(restricted ? appScopes : allScopes).map((id) => (
          <label key={id} className="pat-check">
            <input
              type="checkbox"
              checked={selected.includes(id)}
              onChange={(e) => set(toggle(selected, id, e.target.checked))}
            />
            {restricted && id === "sessions:read"
              ? "查看所选应用的会话"
              : restricted && id === "sessions:revoke"
                ? "结束所选应用的会话"
                : scopeNames[id]}
          </label>
        ))}
      </div>
      <div className="pat-extras">
        <ExecutionMode
          id="pat-scope-mode"
          readOnly={isReadOnly(selected)}
          mode={execution}
          onChange={setExecution}
        />
        {restricted && (
          <div className="pat-note">
            <ShieldCheck aria-hidden />
            共享策略涉及其他应用时，需要同时拥有那些应用的权限。
          </div>
        )}
      </div>
      <div className="pat-actions">
        <Button variant="secondary" onClick={onCancel}>
          取消
        </Button>
        <Button disabled={!selected.length} onClick={() => onSave(selected, execution)}>
          应用权限
        </Button>
      </div>
    </Task>
  );
}
export type Reveal = (issued: Issued) => void;
type SaveResult = { token: TokenView; secret?: string };
export function TokenForm({
  data,
  token,
  onReveal,
  onClose,
}: {
  data: TokenList;
  token?: TokenView;
  onReveal: Reveal;
  onClose: (reload?: boolean) => void;
}) {
  const { execute, admin, actionPending } = useAdmin();
  const [name, rename] = useState(token?.name ?? "");
  const [days, period] = useState("90");
  const [customDate, setDate] = useState("");
  const [kind, choose] = useState<keyof typeof labels>(
    token ? presetName(token.scopes, token.apps) : "read",
  );
  const [custom, setCustom] = useState<Scope[]>(token?.scopes ?? []);
  const [picking, pick] = useState(false);
  const [multiple, setMultiple] = useState((token?.apps?.length ?? 0) > 1);
  const [apps, setApps] = useState<string[] | null>(token?.apps ?? null);
  const [mode, setMode] = useState<TokenConfig["mode"]>(token?.mode ?? "confirm");
  const [advanced, expand] = useState(!!token?.networks.length);
  const [restricted, restrict] = useState(!!token?.networks.length);
  const [networks, update] = useState(token?.networks.join("\n") ?? "");
  const [error, fail] = useState("");
  const [conflict, setConflict] = useState(false);
  const saveButton = useRef<HTMLButtonElement>(null);
  const expiresAt = token
    ? token.expiresAt
    : days === "never"
      ? null
      : days === "custom"
        ? customDate
        : dateAfter(Number(days));
  const scopes = applicable(kind === "custom" ? custom : presets[kind], apps);
  const appOptions = useMemo(
    () => data.apps.map((app) => ({ id: app.id, label: distinctLabel(app, data.apps) })),
    [data.apps],
  );
  const selected = audience({ apps }, data.apps) || "请选择应用";
  const retired = apps?.filter((id) => !data.apps.some((app) => app.id === id)) ?? [];
  const current = token && data.items.find((item) => item.id === token.id);

  const validUntil =
    expiresAt === null
      ? "永不过期"
      : expiresAt
        ? displayDate(expiresAt.includes("T") ? expiresAt : expiresAt + "T23:59:59")
        : "选择日期";
  const fullAccess = kind === "full";
  const readOnly = isReadOnly(scopes);
  const ranges = restricted
    ? networks
        .trim()
        .split(/[,，\s]+/)
        .filter(Boolean)
    : [];
  const config: TokenConfig = {
    name: name.trim(),
    apps,
    scopes,
    networks: ranges,
    mode: readOnly ? "confirm" : mode,
  };
  const { changingAccess, unchanged, notice, stale } = reviewEdit(
    config,
    token,
    conflict ? undefined : current,
  );
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (actionPending || unchanged || stale || retired.length) return;
    const expiry = expiresAt
      ? new Date(expiresAt.includes("T") ? expiresAt : expiresAt + "T23:59:59")
      : null;
    if (!name.trim()) return fail("请填写令牌名称。");
    if (name.includes("seer_pat_") || ranges.some((range) => range.includes("seer_pat_")))
      return fail("请勿在名称或来源地址中填写令牌。");
    if (ranges.length > 20) return fail("最多可以填写 20 个来源地址。");
    if (new Set(ranges).size !== ranges.length) return fail("请删除重复的来源地址。");
    if (
      !token &&
      days !== "never" &&
      (!expiry || expiry.getTime() <= Date.now() || Number.isNaN(expiry.getTime()))
    )
      return fail("请选择今天或之后的有效日期。");
    if (apps && !apps.length) return fail("请至少选择一个应用。");
    if (!scopes.length) return fail("请选择适用于当前应用范围的权限。");
    if (restricted && !data.allowNetworks)
      return fail("无法验证客户端 IP，暂时不能保存此限制。请联系管理员配置可信的 IP 来源。");
    if (restricted && !ranges.length) return fail("请填写允许的来源 IP 地址或 CIDR。");
    const summary =
      token && !changingAccess
        ? `将「${token.name}」改名为「${config.name}」。权限和待确认的请求保持不变。`
        : "「" +
          config.name +
          "」的应用范围为" +
          selected +
          "，权限为" +
          (kind === "custom" ? scopes.map((s) => scopeNames[s]).join("、") : labels[kind]) +
          "。" +
          (ranges.length ? "仅允许私网来源 " + ranges.join("、") + "。" : "仅限私网。") +
          (readOnly
            ? ""
            : mode === "automatic"
              ? "授权范围内的更改可自动执行。轮换应用密钥、更改管理员角色或平台默认验证方式仍需你确认。"
              : "每次写入前都需你确认。") +
          (expiry ? validUntil + " 到期。" : "永不过期。") +
          notice;
    fail("");
    execute<SaveResult>({
      path: token ? "tokens/" + token.id : "tokens",
      method: token ? "PATCH" : "POST",
      version: token?.version,
      body: token ? config : { config, expiresAt: expiry?.toISOString() ?? null },
      summary,
      accept: token ? "验证并保存" : "验证并创建",
      onCancel: () => {
        if (token) requestAnimationFrame(() => saveButton.current?.focus());
      },
      onError: (e) => {
        if (token && ["version_conflict", "inactive_token", "not_found"].includes(e.detail.code)) {
          setConflict(true);
          return;
        }
        fail(
          e.detail.code === "invalid_request" && restricted
            ? "请检查来源格式。每行填写一个 IP 地址或 CIDR，最多 20 行。"
            : explain(e),
        );
      },
      onSuccess: (saved) => {
        if (token) return onClose(true);
        onReveal({ token: saved.token, secret: saved.secret, apps: selected, rotated: false });
      },
    });
  };
  const note = (
    <div className="pat-note">
      <ShieldCheck aria-hidden />
      <span className="min-w-0">
        {readOnly ? (
          <>
            <span className="pat-desktop">只读权限不允许修改配置或发布策略。</span>
            <span className="pat-mobile">仅允许通过私网读取授权数据。</span>
          </>
        ) : mode === "automatic" ? (
          "客户端可自动执行已授权的更改。轮换应用密钥、更改管理员角色或平台默认验证方式仍需你确认。"
        ) : fullAccess ? (
          "每次写入前都需你在令牌详情中确认。应用凭据另行交付，客户端无法通过管理 API 获取密钥。"
        ) : (
          "每次写入前，请在令牌详情中确认请求。"
        )}
        <span className="pat-mobile">
          {apps?.length === 0 ? "请至少选择一个应用。" : `应用范围为${selected}。`}
          {expiresAt === null
            ? "令牌不会过期。"
            : expiresAt
              ? validUntil + " 到期。"
              : "请选择到期日期。"}
        </span>
      </span>
    </div>
  );
  const form = (
    <form className="pat-layout" onSubmit={onSubmit}>
      <fieldset
        disabled={actionPending}
        aria-label="令牌设置"
        className="sa-panel pat-plain pat-editor"
      >
        <header className="pat-desktop">
          <h2>基本信息</h2>
        </header>
        <div className="pat-pair pat-basics">
          <label htmlFor="pat-name">
            名称
            <Input
              id="pat-name"
              value={name}
              onChange={(e) => rename(e.target.value)}
              required
              maxLength={64}
              placeholder="例如，桌面助手"
              autoComplete="off"
            />
          </label>
          {token ? (
            <div>
              到期日期<p>{validUntil}</p>
            </div>
          ) : (
            <label htmlFor="pat-duration">
              有效期
              <NativeSelect id="pat-duration" value={days} onChange={(e) => period(e.target.value)}>
                {[7, 30, 90, 180].map((n) => (
                  <option key={n} value={n}>
                    {n} 天
                  </option>
                ))}
                <option value="custom">自定义日期</option>
                {data.allowPermanent && <option value="never">永不过期</option>}
              </NativeSelect>
            </label>
          )}
          {!token && days === "custom" && (
            <label htmlFor="pat-date">
              到期日期
              <Input
                id="pat-date"
                type="date"
                required
                value={customDate}
                min={dateAfter(0)}
                max={dateAfter(365)}
                onChange={(e) => setDate(e.target.value)}
              />
            </label>
          )}
        </div>
        <div className="pat-grants">
          <fieldset className="pat-options">
            <legend>
              <span>权限</span>
              <button className="pat-link" type="button" onClick={() => pick(true)}>
                自定义权限 <ChevronRight />
              </button>
            </legend>
            {permissions.map((key) => (
              <label key={key} className="pat-option" data-checked={kind === key}>
                <input
                  type="radio"
                  name="grant"
                  checked={kind === key}
                  onChange={() => choose(key)}
                />
                <span>
                  <strong>{labels[key]}</strong>
                  <small>
                    {apps && key === "read"
                      ? "查看所选应用的配置和访问策略。"
                      : apps && key === "full"
                        ? "仅管理所选应用的配置、会话和访问策略，不能新建应用或管理平台用户。"
                        : descriptions[key]}
                  </small>
                </span>
              </label>
            ))}
            {kind === "custom" && (
              <button className="pat-option" type="button" data-checked onClick={() => pick(true)}>
                自定义 · {scopes.map((s) => scopeNames[s]).join("、") || "选择权限"}
              </button>
            )}
          </fieldset>
          <label className="pat-mobile" htmlFor="pat-permission">
            权限
            <NativeSelect
              id="pat-permission"
              value={kind}
              onChange={(e) => {
                const next = e.target.value;
                if (next === "custom") pick(true);
                else if (next === "read" || next === "apps" || next === "full") choose(next);
              }}
            >
              {Object.entries(labels).map(([v, t]) => (
                <option key={v} value={v}>
                  {t}
                </option>
              ))}
            </NativeSelect>
          </label>
          {kind === "custom" && (
            <button type="button" className="pat-mobile pat-link" onClick={() => pick(true)}>
              已选 {scopes.length} 项，修改权限 <ChevronRight />
            </button>
          )}
          <div className="pat-pair">
            <label htmlFor="pat-apps">
              应用范围
              <NativeSelect
                id="pat-apps"
                value={multiple ? "*multiple" : apps === null ? "*" : (apps[0] ?? "")}
                onChange={(e) => {
                  const v = e.target.value;
                  setMultiple(v === "*multiple");
                  setApps(v === "*" ? null : v === "*multiple" ? (apps ?? []) : [v]);
                }}
              >
                {!!apps && !apps.length && (
                  <option value="" disabled>
                    请选择应用
                  </option>
                )}
                {retired.map((id) => (
                  <option disabled key={id} value={id}>
                    已移除的应用 · {id}
                  </option>
                ))}
                <option value="*">所有应用（含新增应用）</option>
                {appOptions.map(({ id, label }) => (
                  <option key={id} value={id}>
                    {label}
                  </option>
                ))}
                {(multiple || data.apps.length > 1) && (
                  <option value="*multiple">选择多个应用</option>
                )}
              </NativeSelect>
            </label>
            <ExecutionMode id="pat-mode" readOnly={readOnly} mode={mode} onChange={setMode} />
          </div>
          {retired.length > 0 && (
            <div className="pat-line">
              <span>部分应用已不存在，请先移除无效项再保存。</span>
              <Button
                type="button"
                variant="outline"
                onClick={() => {
                  const remaining = (apps ?? []).filter((id) => !retired.includes(id));
                  setApps(remaining);
                  setMultiple(remaining.length > 1);
                  fail("");
                }}
              >
                移除无效项（{retired.length}）
              </Button>
            </div>
          )}
          {multiple && (
            <fieldset className="pat-scopes">
              <legend className="sr-only">选择要授权的应用（可多选）</legend>
              {appOptions.map(({ id, label }) => (
                <label key={id} className="pat-check">
                  <input
                    type="checkbox"
                    checked={apps?.includes(id) ?? false}
                    onChange={(e) => setApps(toggle(apps ?? [], id, e.target.checked))}
                  />
                  <span className="min-w-0 wrap-anywhere">{label}</span>
                </label>
              ))}
            </fieldset>
          )}
          <button
            className="pat-advanced"
            type="button"
            aria-expanded={advanced}
            onClick={() => expand(!advanced)}
          >
            <Settings2 />
            高级设置
            <small className="pat-end">{restricted ? "已限制来源" : "仅限私网"}</small>
            <ChevronDown />
          </button>
          {advanced && (
            <div className="pat-extras">
              <label htmlFor="pat-sources">
                允许来源
                <NativeSelect id="pat-sources" value="private" disabled>
                  <option value="private">仅限私网</option>
                </NativeSelect>
              </label>
              <label className="pat-check">
                <input
                  type="checkbox"
                  checked={restricted}
                  disabled={!data.allowNetworks && !restricted}
                  onChange={(e) => restrict(e.target.checked)}
                />
                限制来源 IP 或 CIDR
              </label>
              {!data.allowNetworks && (
                <small>尚未配置可信的客户端 IP 来源，暂时不能添加 IP 限制。</small>
              )}
              {restricted && (
                <label htmlFor="pat-networks">
                  来源地址
                  <Textarea
                    id="pat-networks"
                    value={networks}
                    onChange={(e) => update(e.target.value)}
                    required
                    maxLength={1100}
                    placeholder="每行一个地址，例如 10.1.0.0/24"
                  />
                </label>
              )}
            </div>
          )}
          <div className="pat-mobile">{note}</div>
        </div>
      </fieldset>
      <aside className="sa-panel pat-plain pat-summary">
        <header className="pat-desktop">
          <h2>确认授权</h2>
        </header>
        <Details
          items={[
            ["持有人", admin.name],
            ["应用", selected],
            ["权限", labels[kind]],
            ["到期日期", validUntil],
          ]}
        />
        <div className="pat-desktop">{note}</div>
        {!token && <small className="pat-desktop">创建后只会显示一次完整令牌。</small>}
        {stale && <Notice danger message="令牌状态或权限已变化。请查看最新权限后重新编辑。" />}
        {notice && <p role="status">{notice}</p>}
        {error && <Notice danger message={error} />}
        <Button
          ref={saveButton}
          type="submit"
          disabled={actionPending || unchanged || stale || retired.length > 0}
        >
          {token ? "保存更改" : "创建令牌"}
        </Button>
        <Button
          type="button"
          variant="secondary"
          disabled={actionPending}
          onClick={() => onClose(stale)}
        >
          {stale ? "查看最新权限" : "取消"}
        </Button>
      </aside>
    </form>
  );
  return (
    <>
      {token
        ? !picking &&
          !actionPending && (
            <Task open wide close={() => onClose(stale)} title="编辑权限" description={token.name}>
              {form}
            </Task>
          )
        : form}
      {picking && (
        <ScopePicker
          restricted={!!apps}
          apps={selected}
          mode={mode}
          initial={scopes}
          onCancel={() => pick(false)}
          onSave={(values, execution) => {
            setCustom(values);
            choose("custom");
            setMode(execution);
            pick(false);
          }}
        />
      )}
    </>
  );
}
