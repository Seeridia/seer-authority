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
import { useEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { Button, buttonVariants } from "@/components/ui/button";
import { Placeholder } from "@/components/ui/skeleton";
import { explain, Loading, Notice, useResource } from "@/components/workspace";
import { scopeNames, type TokenDetail, type TokenList, type TokenView } from "@/lib/management";
import { Details, FieldPlaceholders, RowPlaceholders, Status, Task, Tile } from "./common";
import { eventNames as actions } from "./model";
import { useAdmin } from "./proof";
import { Screen } from "./screen";
import { type Reveal, TokenForm } from "./token-form";
import {
  home,
  type Issued,
  labels,
  type McpSetup,
  mcpPath,
  permission,
  startSetup,
} from "./token-model";
import { Created, MCPPage } from "./token-setup";
import {
  audience,
  cancelNewToken,
  displayDate,
  External,
  lastUse,
  NewTokenLink,
  TokenStatus,
} from "./token-shared";

function Tokens({ data }: { data: TokenList }) {
  return (
    <>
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
              {tokenColumns.map((s) => (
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
                <span className="pat-desktop">{t.networks.length ? "私网（限 IP）" : "私网"}</span>
                <ChevronRight />
              </a>
            ))}
          </div>
        ) : (
          <div className="pat-empty">
            <Tile icon={KeyRound} tone="info" />
            <div>
              <h2>还没有个人令牌</h2>
              <p>创建令牌时，只授予脚本或 MCP 客户端需要的权限。</p>
            </div>
            <NewTokenLink />
          </div>
        )}
      </section>
      <TokenHelp />
    </>
  );
}
function Reviews({ data, refreshing }: { data: TokenDetail; refreshing: boolean }) {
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
              "令牌「" +
              data.token.name +
              "」的请求将在验证后" +
              (allow ? "获批并执行" : "被拒绝") +
              "。" +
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
              <Button
                disabled={actionPending || refreshing}
                variant="secondary"
                onClick={() => submit(false)}
              >
                拒绝
              </Button>
              <Button disabled={actionPending || refreshing} onClick={() => submit(true)}>
                批准请求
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
        <p>近 7 天没有使用记录。</p>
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
                        ? "凭据待交付"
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
  rotate: {
    title: "轮换",
    message:
      "新令牌沿用原权限和到期时间，完整值只显示一次。待确认的请求将立即失效。请选择旧令牌的失效时间。",
  },
  pause: {
    title: "暂停",
    message:
      "这枚令牌和过渡期内的旧令牌将暂停使用，待确认的请求将失效。恢复时会重新检查权限和有效期。",
  },
  resume: {
    title: "恢复",
    message: "客户端可重新使用这枚令牌，过渡期内的旧令牌也会恢复可用。已失效的请求不会恢复。",
  },
  revoke: {
    title: "撤销",
    message: "撤销后，令牌和待确认的请求立即失效，无法恢复。请为仍需访问的客户端配置新令牌。",
  },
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
  const editButton = useRef<HTMLButtonElement>(null);
  const restoreEdit = useRef(false);
  useEffect(() => {
    if (edit || refreshing || !restoreEdit.current) return;
    restoreEdit.current = false;
    editButton.current?.focus({ preventScroll: true });
  }, [edit, refreshing]);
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
            ? "旧令牌最多保留 24 小时，不超过原到期时间。待确认的请求将立即失效。"
            : "旧令牌和待确认的请求将立即失效。"
          : controls[op].message),
      accept: "验证并" + label,
      onCancel: () => setChoice(op),
      onError: (e) => fail(explain(e)),
      onSuccess: (value) => {
        if (op === "rotate") {
          return reveal({ token: value.token, secret: value.secret, apps: names, rotated: true });
        }
        refresh();
      },
    });
  }
  return (
    <>
      {error && <Notice danger message={error} />}
      <Reviews data={data} refreshing={refreshing} />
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
              ["执行方式", t.mode === "confirm" ? "每次写入都需确认" : "自动执行（部分需确认）"],
              ["到期日期", displayDate(t.expiresAt)],
            ]}
          />
          <details>
            <summary>查看 {t.scopes.length} 项权限</summary>
            <p>{t.scopes.map((s) => scopeNames[s]).join("、")}</p>
          </details>
          {t.previousUntil && (
            <small>旧令牌过渡期截至 {new Date(t.previousUntil).toLocaleString("zh-CN")}</small>
          )}
          {(active || paused) && (
            <Button
              ref={editButton}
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
                <small>生成新令牌。旧令牌可立即失效，或最多保留 24 小时。</small>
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
              <small>暂停后可以恢复，撤销后无法恢复。两种操作都会使待确认的请求失效。</small>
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
      {edit && (
        <TokenForm
          data={data}
          token={edit}
          onReveal={reveal}
          onClose={(reload) => {
            restoreEdit.current = true;
            editing(undefined);
            if (reload) refresh();
          }}
        />
      )}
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
                    {hours ? "最多保留 24 小时" : "立即失效"}
                    <small>
                      {hours
                        ? "请在过渡期内更新客户端。若令牌提前到期，过渡期也会结束。"
                        : "适用于令牌可能泄露的情况。"}
                    </small>
                  </span>
                </label>
              ))}
              {t.previousUntil && <small>上一次轮换保留的旧令牌将立即失效。</small>}
            </fieldset>
          )}
          {choice === "revoke" && t.previousUntil && (
            <div className="pat-note">
              <LockKeyhole />
              仍在过渡期内的旧令牌也会立即失效。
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
  const [result, reveal] = useState<Issued | McpSetup>();
  const manualToken = useRef("");
  useEffect(() => {
    function clear() {
      // Do not leave a revealed value in the page cached by the browser.
      manualToken.current = "";
      flushSync(() => reveal(undefined));
    }
    window.addEventListener("pagehide", clear);
    return () => window.removeEventListener("pagehide", clear);
  }, []);
  if (result && "tab" in result) return <MCPPage initial={result} issuedToken={manualToken} />;
  if (result)
    return (
      <Created
        issued={result}
        onSetup={(tab) => {
          manualToken.current = tab === "manual" ? (result.secret ?? "") : "";
          reveal(startSetup(result, tab));
          window.history.replaceState(window.history.state, "", mcpPath(tab));
        }}
      />
    );
  const token = data && "token" in data ? data.token : undefined;
  const title = id === "new" ? "创建令牌" : detail ? "令牌详情" : "个人访问令牌";
  return (
    <Screen
      page="tokens"
      title={
        token ? (
          <>
            <span className="pat-desktop">{token.name}</span>
            <span className="pat-mobile">{title}</span>
          </>
        ) : (
          title
        )
      }
      summary={
        token ? (
          <p>
            <span className="pat-desktop">
              个人访问令牌　/　seer_pat_ •••• {token.suffix}　/　创建于{" "}
              {displayDate(token.createdAt)}
            </span>
            <span className="pat-mobile pat-detail-title">
              {token.name} <TokenStatus status={token.status} />
            </span>
            <code className="pat-mobile">seer_pat_•••• {token.suffix}</code>
          </p>
        ) : !id ? (
          <p className="pat-mobile">为脚本或 AI 工具创建独立令牌。</p>
        ) : undefined
      }
      actions={
        <>
          <External />
          {token && (
            <a className={buttonVariants({ variant: "secondary" }) + " pat-desktop"} href={home}>
              返回列表
            </a>
          )}
          {!id && !!data?.items.length && <NewTokenLink />}
          {!id && !data && !error && <Placeholder className="sk-field pat-create-skeleton" />}
        </>
      }
    >
      <Loading error={error} retry={retry} skeleton={<TokenSkeleton id={id} />}>
        {data &&
          !error &&
          (detail && "token" in data ? (
            <Detail data={data} reveal={reveal} refreshing={refreshing} />
          ) : id === "new" ? (
            <TokenForm data={data} onReveal={reveal} onClose={cancelNewToken} />
          ) : (
            <Tokens data={data} />
          ))}
      </Loading>
    </Screen>
  );
}

const tokenColumns = ["名称", "权限", "状态", "最近使用", "到期日期", "来源"];
function TokenSkeleton({ id }: { id?: string }) {
  const creating = id === "new";
  return (
    <>
      {!id ? (
        <>
          <section className="sa-panel pat-plain pat-list">
            <header className="pat-desktop">
              <h2>我的令牌</h2>
              <small>仅显示本人创建的令牌</small>
            </header>
            <div>
              <div className="pat-table pat-desktop">
                {tokenColumns.map((label) => (
                  <span key={label}>{label}</span>
                ))}
              </div>
              {[1, 2, 3].map((key) => (
                <div className="pat-table pat-entry" key={key}>
                  <div>
                    <strong>
                      <Placeholder />
                    </strong>
                    <small>
                      <Placeholder className="sk-sub" />
                    </small>
                  </div>
                  <span className="pat-desktop">
                    <Placeholder />
                  </span>
                  <Placeholder className="sk-tag" />
                  {tokenColumns.slice(3).map((label) => (
                    <span key={label} className="pat-desktop">
                      <Placeholder />
                    </span>
                  ))}
                  <Placeholder className="sk-icon" />
                </div>
              ))}
            </div>
          </section>
          <TokenHelp />
        </>
      ) : creating ? (
        <div className="pat-layout">
          <section className="sa-panel pat-plain pat-editor">
            <header className="pat-desktop">
              <h2>基本信息</h2>
            </header>
            <div className="pat-pair pat-basics">
              <PendingField label="名称" />
              <PendingField label="有效期" />
            </div>
            <div className="pat-grants">
              <div className="pat-options">
                权限
                {[labels.read, labels.apps, labels.full].map((name) => (
                  <div className="pat-option" key={name}>
                    <Placeholder className="sk-radio" />
                    <div className="grow">
                      <strong>{name}</strong>
                      <small>
                        <Placeholder />
                      </small>
                    </div>
                  </div>
                ))}
              </div>
              <div className="pat-mobile">
                <PendingField label="权限" />
              </div>
              <div className="pat-pair">
                <PendingField label="应用范围" />
                <div className="pat-desktop">
                  <PendingField label="执行方式" />
                </div>
              </div>
              <div className="pat-advanced">
                <Placeholder />
                <Placeholder className="sk-sub" />
              </div>
              <div className="pat-mobile">
                <Placeholder className="sk-field" />
              </div>
            </div>
          </section>
          <section className="sa-panel pat-plain pat-summary">
            <header className="pat-desktop">
              <h2>确认授权</h2>
            </header>
            <FieldPlaceholders labels={["持有人", "应用", "权限", "到期日期"]} />
            <div className="pat-desktop">
              <Placeholder className="sk-field" />
            </div>
            <div className="pat-desktop">
              <Placeholder />
            </div>
            <Placeholder className="sk-field" />
            <Placeholder className="sk-field" />
          </section>
        </div>
      ) : (
        <div className="pat-layout pat-detail">
          <section className="sa-panel pat-plain">
            <header className="pat-desktop">
              <h2>访问权限</h2>
              <Placeholder className="sk-tag" />
            </header>
            <FieldPlaceholders
              labels={["持有人", "权限", "应用范围", "允许来源", "执行方式", "到期日期"]}
            />
            <Placeholder />
            <Placeholder className="sk-field" />
          </section>
          <section className="sa-panel pat-plain">
            <header>
              <h2>最近使用</h2>
              <small>近 7 天</small>
            </header>
            <RowPlaceholders count={2} />
          </section>
        </div>
      )}
    </>
  );
}
function PendingField({ label }: { label: string }) {
  return (
    <div className="grid w-full gap-2">
      {label}
      <Placeholder className="sk-field" />
    </div>
  );
}

function TokenHelp() {
  return (
    <>
      <div className="pat-pair pat-help pat-desktop">
        <section className="sa-panel">
          <div className="pat-line">
            <Tile icon={Terminal} tone="info" />
            <div>
              <strong>接入 MCP</strong>
              <small>手动配置或由 Agent 配置。</small>
            </div>
          </div>
          <a href="/admin/mcp" className="pat-link">
            查看接入方式 <ArrowRight />
          </a>
        </section>
        <section className="sa-panel">
          <div className="pat-line">
            <Tile icon={BookOpen} tone="info" />
            <strong>使用管理 API</strong>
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
