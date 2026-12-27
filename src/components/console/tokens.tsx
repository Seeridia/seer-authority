"use client";
import {
  ArrowRight,
  BookOpen,
  ChevronRight,
  History,
  KeyRound,
  LockKeyhole,
  Terminal,
} from "lucide-react";
import { useEffect, useState } from "react";
import { Button, buttonVariants } from "@/components/ui/button";
import { explain, Loading, Notice, useResource } from "@/components/workspace";
import { scopeNames, type TokenDetail, type TokenList, type TokenView } from "@/lib/management";
import { Details, Status, Task, Tile } from "./common";
import { eventNames as actions } from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";
import { type Reveal, TokenForm } from "./token-form";
import { Created, type Issued, MCPPage } from "./token-setup";
import {
  audience,
  displayDate,
  External,
  home,
  lastUse,
  permission,
  TokenHeading,
  TokenStatus,
} from "./token-shared";

function Tokens({ data }: { data: TokenList }) {
  const create = (
    <a className="sa-primary" href={home + "/new"}>
      创建令牌
    </a>
  );
  return (
    <>
      <TokenHeading
        title="个人访问令牌"
        description={
          <>
            为脚本或 AI 工具创建令牌。
            <span className="pat-desktop">每个令牌只能使用你已有的权限。</span>
          </>
        }
      >
        {data.items.length > 0 && create}
      </TokenHeading>
      <section className="sa-panel pat-plain pat-list">
        <header className="pat-desktop">
          <h2>
            我的令牌 <Status>{data.items.length} 枚</Status>
          </h2>
          <small>仅显示本人创建的令牌</small>
        </header>
        {data.items.length ? (
          <div>
            <div className="pat-table pat-desktop">
              {["名称", "权限", "状态", "最近使用", "到期日期", "来源"].map((s) => (
                <span key={s}>{s}</span>
              ))}
            </div>
            {data.items.map((t) => (
              <a className="pat-table pat-entry" key={t.id} href={home + "/" + t.id}>
                <div>
                  <strong>{t.name}</strong>
                  <code className="pat-desktop">seer_pat_ •••• {t.suffix}</code>
                  <small className="pat-mobile">
                    {permission(t)}　·　{lastUse(t.lastUsedAt)}
                  </small>
                </div>
                <span className="pat-desktop">
                  {permission(t)}
                  {t.apps ? " · " + audience(t, data.apps) : ""}
                </span>
                <div>
                  {t.pending ? (
                    <Status tone="warning">{t.pending} 项待确认</Status>
                  ) : (
                    <TokenStatus status={t.status} />
                  )}
                </div>
                <time className="pat-desktop">{lastUse(t.lastUsedAt)}</time>
                <time className="pat-desktop">{displayDate(t.expiresAt)}</time>
                <span className="pat-desktop">{t.networks.length ? "指定来源" : "私网"}</span>
                <ChevronRight />
              </a>
            ))}
          </div>
        ) : (
          <div className="pat-empty">
            <Tile icon={KeyRound} tone="info" />
            <div>
              <h2>还没有个人令牌</h2>
              <p>为自动化脚本或 MCP 客户端创建第一枚令牌。</p>
            </div>
            {create}
          </div>
        )}
      </section>
      <div className="pat-pair pat-desktop">
        <section className="sa-panel">
          <div className="pat-line">
            <Tile icon={Terminal} tone="info" />
            <div>
              <strong>接入 MCP</strong>
              <small>复制完整配置，或让 Agent 在本机帮你配置。</small>
            </div>
          </div>
          <a href="/admin/mcp" className="pat-link">
            查看接入方式 <ArrowRight />
          </a>
        </section>
        <section className="sa-panel">
          <div className="pat-line">
            <Tile icon={BookOpen} tone="info" />
            <div>
              <strong>使用管理 API</strong>
              <small>文档站提供身份验证、接口参数和请求示例。</small>
            </div>
          </div>
          <External>在文档站查看 API</External>
        </section>
      </div>
      <a className="pat-link pat-mobile" href="/admin/mcp?tab=agent">
        用 Agent 配置 MCP <ArrowRight />
      </a>
    </>
  );
}
function Reviews({ data }: { data: TokenDetail }) {
  const { execute, refresh, actionPending } = useAdmin();
  const [error, fail] = useState("");
  if (!data.approvals.length) return null;
  return (
    <section className="sa-panel pat-review">
      <header>
        <h2>
          等待你确认 <Status tone="warning">{data.approvals.length} 项</Status>
        </h2>
      </header>
      {error && <Notice message={error} danger />}
      {data.approvals.map((r) => {
        const title = actions[r.action] ?? r.action;
        function submit(allow: boolean) {
          fail("");
          execute({
            path: "tokens/approvals/" + r.id + (allow ? "/approve" : "/deny"),
            method: "POST",
            body: { inputHash: r.inputHash },
            summary:
              "为「" +
              data.token.name +
              "」" +
              (allow ? "批准" : "拒绝") +
              "这次请求。" +
              title +
              " · " +
              r.target,
            accept: allow ? "验证并批准" : "验证并拒绝",
            onSuccess: refresh,
            onError: (e) => fail(explain(e)),
          });
        }
        return (
          <article key={r.id}>
            <div className="pat-line">
              <strong>{title}</strong>
              <small>
                {r.source} · {new Date(r.expiresAt).toLocaleTimeString("zh-CN")} 前有效
              </small>
            </div>
            <code>
              {r.method} /{r.path}
              {r.version ? " · 版本 " + r.version : ""}
            </code>
            {r.body && <pre>{JSON.stringify(r.body, null, 2)}</pre>}
            <div className="pat-actions">
              <Button disabled={actionPending} variant="secondary" onClick={() => submit(false)}>
                拒绝
              </Button>
              <Button disabled={actionPending} onClick={() => submit(true)}>
                确认更改
              </Button>
            </div>
          </article>
        );
      })}
    </section>
  );
}
function Recent({ data }: { data: TokenDetail }) {
  return (
    <section className="sa-panel pat-plain pat-recent">
      <header>
        <h2>最近使用</h2>
        <small>近 7 天</small>
      </header>
      {!data.recent.length ? (
        <p>这枚令牌还没有使用记录。</p>
      ) : (
        <div>
          {data.recent.map((event) => {
            const target = data.apps.find((a) => a.id === event.target)?.name;
            const reason =
              event.reason === "insufficient_scope"
                ? "权限不足"
                : event.reason === "source_not_allowed"
                  ? "来源不符"
                  : event.reason === "invalid_token"
                    ? "令牌失效"
                    : event.reason === "approval_denied"
                      ? "已拒绝"
                      : event.reason === "not_found"
                        ? "未找到"
                        : "未通过";
            return (
              <div className="pat-log" key={event.id}>
                <time title={new Date(event.at).toLocaleString("zh-CN")}>{lastUse(event.at)}</time>
                <span>
                  {event.reason === "preview" ? "预览 · " : ""}
                  {actions[event.action] ?? event.action}
                </span>
                <small>
                  {event.source}
                  {target ? " · " + target : ""}
                </small>
                <Status tone={event.decision === "allowed" ? "success" : "warning"}>
                  {event.decision === "allowed"
                    ? "成功"
                    : event.decision === "pending"
                      ? event.reason === "delivery_required"
                        ? "待交付"
                        : "待确认"
                      : reason}
                </Status>
              </div>
            );
          })}
        </div>
      )}
    </section>
  );
}

const controls = {
  rotate: { title: "轮换", message: "新令牌沿用原有权限。请在旧令牌失效前更新客户端。" },
  pause: {
    title: "暂停",
    message: "API 和 MCP 请求将立即停止。恢复时会重新检查持有人权限和有效期。",
  },
  resume: { title: "恢复", message: "恢复后，使用这枚令牌的客户端可再次访问已授权的资源。" },
  revoke: { title: "撤销", message: "使用令牌的客户端将立即断开。要重新连接，必须重新创建令牌。" },
};
type Control = keyof typeof controls;
function Detail({
  data,
  reveal,
  refreshing,
}: {
  data: TokenDetail;
  reveal: Reveal;
  refreshing: boolean;
}) {
  const { admin, execute, actionPending, refresh } = useAdmin();
  const [choice, setChoice] = useState<Control>();
  const [overlap, setOverlap] = useState(0);
  // Keep the edit version with the draft, even if the details revalidate.
  const [edit, editing] = useState<TokenView>();
  const [error, fail] = useState("");
  const t = data.token;
  const active = t.status === "active";
  const paused = t.status === "paused";
  const canRevoke = t.status !== "revoked";
  const names = audience(t, data.apps);
  function act(op: Control) {
    const label = controls[op].title;
    setChoice(undefined);
    fail("");
    execute<{ token: TokenView; secret?: string }>({
      method: "POST",
      path: "tokens/" + t.id + "/" + op,
      version: t.version,
      body: op === "rotate" ? { overlapHours: overlap } : undefined,
      summary:
        label +
        "「" +
        t.name +
        "」。" +
        (op === "rotate"
          ? overlap
            ? "旧令牌将在 24 小时后或到期时失效。"
            : "旧令牌将立即失效。"
          : controls[op].message),
      accept: "验证并" + label,
      onCancel: () => setChoice(op),
      onError: (e) => fail(explain(e)),
      onSuccess: (value) => {
        if (op === "rotate") {
          if (!value.secret) {
            fail("令牌已轮换，完整值已显示过。如未保存，请再次轮换。");
            refresh();
            return;
          }
          return reveal({ token: value.token, secret: value.secret, apps: names, rotated: true });
        }
        refresh();
      },
    });
  }
  if (edit)
    return (
      <TokenForm
        data={data}
        token={edit}
        onReveal={reveal}
        onClose={() => {
          editing(undefined);
          refresh();
        }}
      />
    );
  return (
    <>
      <TokenHeading
        title={
          <>
            <span className="pat-desktop">{t.name}</span>
            <span className="pat-mobile">令牌详情</span>
          </>
        }
        description={
          <>
            <span className="pat-desktop">
              个人访问令牌　/　seer_pat_ •••• {t.suffix}　/　创建于 {displayDate(t.createdAt)}
            </span>
            <span className="pat-mobile pat-detail-title">
              {t.name} <TokenStatus status={t.status} />
            </span>
            <code className="pat-mobile">seer_pat_•••• {t.suffix}</code>
          </>
        }
      >
        <a className={buttonVariants({ variant: "secondary" }) + " pat-desktop"} href={home}>
          返回列表
        </a>
      </TokenHeading>
      {error && <Notice danger message={error} />}
      <Reviews data={data} />
      <div className="pat-layout pat-detail">
        <section className="sa-panel pat-plain">
          <header className="pat-desktop">
            <h2>访问权限</h2>
            <TokenStatus status={t.status} />
          </header>
          <Details
            items={[
              ["持有人", admin.name],
              ["权限", permission(t)],
              ["应用范围", names],
              ["允许来源", t.networks.length ? t.networks.join("、") : "仅限私网"],
              ["执行方式", t.mode === "confirm" ? "敏感操作需确认" : "自动执行已授权操作"],
              ["到期日期", displayDate(t.expiresAt)],
            ]}
          />
          <details>
            <summary>查看 {t.scopes.length} 项权限</summary>
            <p>{t.scopes.map((s) => scopeNames[s]).join("、")}</p>
          </details>
          {t.previousUntil && (
            <small>旧令牌有效至 {new Date(t.previousUntil).toLocaleString("zh-CN")}</small>
          )}
          {(active || paused) && (
            <Button
              variant="secondary"
              disabled={refreshing || actionPending}
              onClick={() => editing(t)}
            >
              编辑权限
            </Button>
          )}
        </section>
        <Recent data={data} />
      </div>
      {canRevoke && (
        <section className="sa-panel pat-plain pat-tools">
          {active && (
            <div className="pat-line">
              <Tile icon={History} tone="info" />
              <div>
                <strong>轮换令牌</strong>
                <small>生成新令牌，为正在使用的客户端留出切换时间。</small>
              </div>
              <Button
                disabled={actionPending || refreshing}
                className="pat-end"
                variant="secondary"
                onClick={() => setChoice("rotate")}
              >
                轮换令牌
              </Button>
            </div>
          )}
          <div className="pat-line">
            <Tile icon={LockKeyhole} tone="info" />
            <div>
              <strong>停用令牌</strong>
              <small>暂停后可以恢复。撤销后无法恢复，使用此令牌的所有请求都将失效。</small>
            </div>
            <div className="pat-actions pat-end">
              {(active || paused) && (
                <Button
                  variant="secondary"
                  disabled={actionPending || refreshing}
                  onClick={() => setChoice(paused ? "resume" : "pause")}
                >
                  {paused ? "恢复" : "暂停"}
                </Button>
              )}
              <button
                type="button"
                className="pat-danger"
                disabled={actionPending || refreshing}
                onClick={() => setChoice("revoke")}
              >
                撤销令牌
              </button>
            </div>
          </div>
        </section>
      )}
      <a href={home} className="sa-primary pat-mobile">
        返回列表
      </a>
      {choice && (
        <Task
          open
          close={() => setChoice(undefined)}
          title={controls[choice].title + "「" + t.name + "」？"}
          description={controls[choice].message}
        >
          {choice === "rotate" && (
            <fieldset className="pat-rotate">
              {[0, 24].map((hours) => (
                <label key={hours} className="pat-option" data-checked={overlap === hours}>
                  <input
                    type="radio"
                    name="overlap"
                    checked={overlap === hours}
                    onChange={() => setOverlap(hours)}
                  />
                  <span>
                    {hours ? "24 小时后失效" : "立即失效"}
                    <small>
                      {hours ? "留出时间更新脚本和客户端。" : "适用于令牌可能泄露的情况。"}
                    </small>
                  </span>
                </label>
              ))}
              {t.previousUntil && <small>之前处于过渡期的旧令牌会立即失效。</small>}
            </fieldset>
          )}
          {choice === "revoke" && t.previousUntil && (
            <div className="pat-note">
              <LockKeyhole />
              轮换期间，新旧令牌同时失效。
            </div>
          )}
          <div className="pat-actions">
            <Button variant="secondary" onClick={() => setChoice(undefined)}>
              取消
            </Button>
            <Button
              variant={choice === "revoke" ? "destructive" : "default"}
              onClick={() => act(choice)}
            >
              确认{controls[choice].title}
            </Button>
          </div>
        </Task>
      )}
    </>
  );
}

export function TokenPage({ id }: { id?: string }) {
  const { revision } = useAdmin();
  const detail = id && id !== "new";
  const { data, error, retry, refreshing } = useResource<TokenDetail | TokenList>(
    "admin/tokens" + (detail ? "/" + id : ""),
    revision,
  );
  const [issued, reveal] = useState<Issued>();
  const [setup, show] = useState<"manual" | "agent">();
  useEffect(() => {
    function clear() {
      reveal(undefined);
      show(undefined);
    }
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  if (issued)
    return setup ? (
      <MCPPage issued={issued} initial={setup} />
    ) : (
      <Created issued={issued} onSetup={show} />
    );
  return (
    <Screen page="tokens">
      {!data || error ? (
        <Loading error={error} retry={retry} />
      ) : detail && "token" in data ? (
        <Detail data={data} reveal={reveal} refreshing={refreshing} />
      ) : id === "new" ? (
        <TokenForm data={data} onReveal={reveal} onClose={retry} />
      ) : (
        <Tokens data={data} />
      )}
    </Screen>
  );
}
