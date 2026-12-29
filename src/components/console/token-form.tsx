"use client";
import { ChevronDown, ChevronRight, Settings2, ShieldCheck } from "lucide-react";
import { type FormEvent, useState } from "react";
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
  sameAccess,
  scopeNames,
  type TokenConfig,
  type TokenList,
  type TokenView,
} from "@/lib/management";
import { Details, Task } from "./common";
import { useAdmin } from "./proof";
import type { Issued } from "./token-setup";
import { audience, displayDate, home, labels, TokenHeading } from "./token-shared";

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
function ScopePicker({
  initial,
  restricted,
  onSave,
  onCancel,
}: {
  initial: Scope[];
  restricted: boolean;
  onSave: (s: Scope[]) => void;
  onCancel: () => void;
}) {
  const [selected, set] = useState(initial);
  return (
    <Task
      open
      close={onCancel}
      title="自定义权限"
      description="只勾选客户端需要的权限。未授权的操作会被拒绝。"
    >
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
            <small>{id}</small>
          </label>
        ))}
      </div>
      <div className="pat-actions">
        <Button variant="secondary" onClick={onCancel}>
          取消
        </Button>
        <Button disabled={!selected.length} onClick={() => onSave(selected)}>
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
  onClose: () => void;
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
  const expiresAt = token
    ? token.expiresAt
    : days === "never"
      ? null
      : days === "custom"
        ? customDate
        : dateAfter(Number(days));
  const scopes = applicable(kind === "custom" ? custom : presets[kind], apps);
  const selected = audience({ apps }, data.apps) || "请选择应用";
  const retired = apps?.filter((id) => !data.apps.some((app) => app.id === id)) ?? [];
  const current = token && data.items.find((item) => item.id === token.id);
  const stale = !!token && (current?.version !== token.version || current.status !== token.status);

  const validUntil =
    expiresAt === null
      ? "永不过期"
      : expiresAt
        ? displayDate(expiresAt.includes("T") ? expiresAt : expiresAt + "T23:59:59")
        : "选择日期";
  const fullAccess = kind === "full";
  const readOnly = scopes.every((scope) => scope.endsWith(":read"));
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
  const changingAccess = !!token && !sameAccess(config, token);
  const unchanged = !!token && !changingAccess && token.name === config.name;
  const notice =
    changingAccess && current?.pending ? `保存后，${current.pending} 项待确认的请求将失效。` : "";
  const onSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (actionPending || unchanged || stale || retired.length) return;
    const expiry = expiresAt
      ? new Date(expiresAt.includes("T") ? expiresAt : expiresAt + "T23:59:59")
      : null;
    if (!name.trim()) return fail("请填写令牌名称。");
    if (name.includes("seer_pat_")) return fail("请填写便于识别的名称，不要粘贴令牌。");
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
      onError: (e) =>
        fail(
          e.detail.code === "invalid_request" && restricted
            ? "请检查来源格式。每行填写一个 IP 地址或 CIDR，最多 20 行。"
            : explain(e),
        ),
      onSuccess: (saved) => {
        if (token) return onClose();
        if (!saved.secret)
          return fail("令牌已创建，无法再次查看完整值。如果没有保存，请打开令牌详情进行轮换。");
        onReveal({ token: saved.token, secret: saved.secret, apps: selected, rotated: false });
      },
    });
  };
  return (
    <>
      <TokenHeading
        title={token ? "编辑权限" : "创建令牌"}
        description={
          <span className="pat-desktop pat-long">为每个客户端单独创建令牌，方便日后撤销。</span>
        }
      />
      <form className="pat-layout" onSubmit={onSubmit}>
        <fieldset
          disabled={actionPending}
          aria-label="令牌设置"
          className="sa-panel pat-plain pat-editor"
        >
          <header className="pat-desktop">
            <h2>基本信息</h2>
          </header>
          <div className="pat-pair">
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
                <NativeSelect
                  id="pat-duration"
                  value={days}
                  onChange={(e) => period(e.target.value)}
                >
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
                {data.apps.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
                {(multiple || data.apps.length > 1) && (
                  <option value="*multiple">选择多个应用</option>
                )}
              </NativeSelect>
            </label>
            <label htmlFor="pat-mode" className={readOnly ? "pat-desktop" : undefined}>
              执行方式
              <NativeSelect
                id="pat-mode"
                disabled={readOnly}
                value={readOnly ? "confirm" : mode}
                onChange={(e) => setMode(e.target.value === "automatic" ? "automatic" : "confirm")}
              >
                <option value="confirm">每次写入都需确认</option>
                <option value="automatic">自动执行（部分需确认）</option>
              </NativeSelect>
            </label>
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
            <div className="pat-scopes">
              {data.apps.map((a) => (
                <label key={a.id} className="pat-check">
                  <input
                    type="checkbox"
                    checked={apps?.includes(a.id) ?? false}
                    onChange={(e) => setApps(toggle(apps ?? [], a.id, e.target.checked))}
                  />
                  {a.name}
                </label>
              ))}
            </div>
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
        </fieldset>
        <aside className="sa-panel pat-plain pat-summary">
          <header className="pat-desktop">
            <h2>确认授权</h2>
          </header>
          <Details
            items={[
              ["持有人", admin.name],
              ["应用", selected || "尚未选择"],
              ["权限", labels[kind]],
              ["到期日期", validUntil],
            ]}
          />
          <div className="pat-note">
            <ShieldCheck />
            <span>
              {readOnly ? (
                <>
                  <span className="pat-desktop">只读权限不允许修改配置或发布策略。</span>
                  <span className="pat-mobile">
                    应用范围为{selected}，只能读取已授权的数据。
                    {expiresAt === null ? "令牌不会过期。" : "令牌将在 " + validUntil + " 到期。"}
                  </span>
                </>
              ) : mode === "automatic" ? (
                "客户端可自动执行已授权的更改。轮换应用密钥、更改管理员角色或平台默认验证方式仍需你确认。"
              ) : fullAccess ? (
                "每次写入前都需你在令牌详情中确认。应用凭据另行交付，客户端无法通过管理 API 获取密钥。"
              ) : (
                "每次写入前，请在令牌详情中确认请求。"
              )}
              {!readOnly && (
                <span className="pat-mobile">
                  {selected} · {validUntil}
                </span>
              )}
            </span>
          </div>
          {!token && <small className="pat-desktop">创建后只会显示一次完整令牌。</small>}
          {stale && <Notice danger message="令牌设置已更新，请取消编辑并核对最新权限。" />}
          {notice && <p role="status">{notice}</p>}
          {error && <Notice danger message={error} />}
          <Button
            type="submit"
            disabled={actionPending || unchanged || stale || retired.length > 0}
          >
            {token ? "保存更改" : "创建令牌"}
          </Button>
          <Button
            type="button"
            variant="secondary"
            disabled={actionPending}
            onClick={token ? onClose : () => window.location.assign(home)}
          >
            取消
          </Button>
        </aside>
      </form>
      {picking && (
        <ScopePicker
          restricted={!!apps}
          initial={scopes}
          onCancel={() => pick(false)}
          onSave={(values) => {
            setCustom(values);
            choose("custom");
            pick(false);
          }}
        />
      )}
    </>
  );
}
