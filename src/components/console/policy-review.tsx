"use client";

import { ArrowRight, UserRound } from "lucide-react";
import { useEffect, useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice, when } from "@/components/workspace";
import type { Application, Book } from "@/lib/policy";
import { deliveryStatus } from "./application-model";
import { Metrics, Panel, type Snapshot, Title, verdict } from "./blocks";
import styles from "./checks.module.css";
import { Status } from "./common";
import { type Apps, distinctLabel, short } from "./model";
import { DenialRisk, denialMessage, PolicyChanges, PolicyConflict } from "./policy-changes";
import { publication, samePolicy } from "./policy-draft";
import { reviewPolicy } from "./policy-impact";
import { DecisionTrace, newTab, Regression, tones } from "./policy-results";
import { useAdmin } from "./proof";
import { useClients } from "./use-clients";

function deliveryIssues(apps: Application[], clients: Apps["items"]) {
  const byId = new Map(clients.map((client) => [client.id, client]));
  return apps.flatMap((app) => {
    const item = byId.get(app.id);
    if (item?.delivery === "ready" || item?.delivery === "external") return [];
    const status = item ? deliveryStatus(item).issue : "未查到交付状态";
    return [{ app, status }];
  });
}

export function Review({
  data,
  book: initialBook,
  version = data.version,
  back,
  done,
}: {
  data: Snapshot;
  book: Book;
  version?: number;
  back: () => void;
  done: () => void;
}) {
  const { confirm, revision, actionPending } = useAdmin();
  useEffect(() => {
    function returnOnEscape(event: KeyboardEvent) {
      if (event.key !== "Escape" || event.defaultPrevented || actionPending) return;
      if (
        event.target instanceof Element &&
        event.target.closest('[role="dialog"], [role="alertdialog"]')
      )
        return;
      back();
    }
    window.addEventListener("keydown", returnOnEscape);
    return () => window.removeEventListener("keydown", returnOnEscape);
  }, [actionPending, back]);
  const [draft] = useState(() => ({ book: initialBook, version }));
  const { book } = draft;
  const request = publication(draft, data);
  const review = useMemo(
    () => (draft.version === data.version ? reviewPolicy(data, draft.book) : null),
    [data, draft],
  );
  const clients = useClients(review?.apps.length ? "admin/clients" : null, revision);
  if (!request || !review)
    return (
      <>
        <PolicyConflict data={data} draft={draft} />
        <Button className="self-start" variant="outline" onClick={back}>
          返回编辑
        </Button>
      </>
    );
  const { apps, rows, totals, regression, errors } = review;
  const checking = !clients.error && (!clients.data || clients.refreshing);
  const unresolved = clients.data ? deliveryIssues(apps, clients.data.items) : [];
  const deliveryBlocked = apps.length > 0 && (checking || !!clients.error || unresolved.length > 0);
  const { gained, lost, stopped, reauth } = totals;
  const scope =
    apps.map((app) => distinctLabel(app, data.apps)).join("、") || "策略目录 · 没有应用引用";
  const unchanged = samePolicy(book, data.book);
  const label = unchanged
    ? `已发布 v${draft.version}`
    : `${scope} · v${draft.version} → v${draft.version + 1}`;
  const closing = denialMessage(review, data.apps);
  const blocked = unchanged || deliveryBlocked || regression.blocked || !!errors.length;
  function publish() {
    if (!request || blocked) return;
    confirm({
      method: "PUT",
      title: "发布访问策略？",
      summary: `${label}。${closing}预计 ${gained} 个账户获得访问权限，${lost} 个账户失去访问权限。${stopped} 个会话将中断，${reauth} 个账户需要重新登录。`,
      ...request,
      path: "policies",
      danger: !!closing,
      accept: "确认发布",
      success: "策略已发布。",
      after: done,
    });
  }
  return (
    <>
      <Title title="发布前检查" sub={label}>
        <div className="sa-buttons">
          <Button variant="outline" onClick={back}>
            返回编辑
          </Button>
          <Button disabled={blocked} onClick={publish}>
            发布策略
          </Button>
        </div>
      </Title>
      <div className={styles.summary}>
        <Metrics
          items={[
            ["新增访问权限", gained, "按账户去重", "#changes"],
            [
              "失去访问权限",
              <span key="loss" data-loss={lost > 0}>
                {lost}
              </span>,
              "按账户去重",
              "#changes",
            ],
            ["预计中断的会话", stopped, "按会话统计", "#changes"],
            ["需要重新登录", reauth, "仍可访问的账户", "#changes"],
          ]}
        />
      </div>
      {unchanged && (
        <Notice message="当前没有待发布的更改。返回编辑后，可预览草稿对账户和会话的影响。" />
      )}
      <DenialRisk message={closing} />
      {errors.map(({ app, message }) => (
        <Notice
          key={app.id + message}
          danger
          message={`${distinctLabel(app, data.apps)} · ${message}`}
        />
      ))}
      <div className={styles.review}>
        <div id="changes" tabIndex={-1}>
          <Panel title="受影响的账户" action={<small>截至 {when(data.at)}</small>}>
            {!rows.length && <p>模拟结果未显示访问变化或会话中断。</p>}
            {rows.map(({ app, person, current, future, stop }) => (
              <article key={JSON.stringify([app.id, person.id])} className={styles.account}>
                <header>
                  <UserRound aria-hidden="true" />
                  <div>
                    <strong>{person.name}</strong>
                    <small>
                      {distinctLabel(app, data.apps)} · {future.reason}
                    </small>
                  </div>
                  <div className={styles.verdict}>
                    {verdict[current.verdict]} <ArrowRight size={15} aria-hidden="true" />
                    <span className="sr-only">发布后</span>
                    <Status tone={tones[future.verdict]}>{verdict[future.verdict]}</Status>
                  </div>
                </header>
                <p>
                  {stop
                    ? `预计中断 ${stop} 个会话。`
                    : future.verdict === "deny"
                      ? "当前没有活动会话。"
                      : ""}
                  {future.verdict === "deny"
                    ? "发布后将无法登录此应用。"
                    : stop
                      ? "仍有访问权限，需重新登录。"
                      : "发布后可以访问此应用。"}
                </p>
                <details>
                  <summary>查看判定过程</summary>
                  <strong>已发布 · {current.reason}</strong>
                  <DecisionTrace decision={current} />
                  <strong>草稿 · {future.reason}</strong>
                  <DecisionTrace decision={future} />
                </details>
              </article>
            ))}
            <small>
              按已连接私网并完成本次双重验证模拟。同一账户可以在不同应用分别获得和失去权限，会话数按当前记录估算。
            </small>
            {apps.some((app) => !app.enabled) && <small>尚未启用的应用按停用状态模拟。</small>}
          </Panel>
        </div>
        <div className="sa-stack">
          <Panel title="更改内容" action={<a href="#policy-changes">查看明细</a>}>
            <p>
              {unchanged
                ? "与已发布版本一致"
                : apps.length
                  ? `影响 ${apps.length} 个应用 · ${scope}`
                  : scope}
            </p>
          </Panel>
          <Panel title="回归测试" action={<a href="#regression">查看用例</a>}>
            <div role="status">
              {regression.blocked ? (
                <p>
                  <Status tone="destructive">无法发布</Status> {regression.failed} 失败 ·{" "}
                  {regression.unknown} 条件未知
                </p>
              ) : regression.passed ? (
                <p>
                  <Status tone="success">通过</Status> {regression.passed} 项检查均符合预期。
                </p>
              ) : (
                <p>暂无已保存的用例。</p>
              )}
            </div>
          </Panel>
          {apps.length > 0 && (
            <Panel
              title="应用凭据交付"
              action={
                <Button type="button" variant="outline" disabled={checking} onClick={clients.retry}>
                  {clients.error ? "重试交付检查" : "刷新交付状态"}
                </Button>
              }
            >
              <div role="status" id="delivery-check">
                {checking ? (
                  <p>正在检查 {apps.length} 个受影响应用的凭据交付状态…</p>
                ) : clients.error ? (
                  <p>暂时无法核实交付状态，无法发布。草稿已保留，请重试。</p>
                ) : unresolved.length ? (
                  <>
                    <p>暂时无法发布。请核实以下应用的凭据交付情况，再回到本页刷新状态。</p>
                    {unresolved.map(({ app, status }) => (
                      <div className={`sa-line ${styles.delivery}`} key={app.id}>
                        <div>
                          <strong>{app.name || app.id}</strong>
                          <small>
                            {status} · {short(app.id)}
                          </small>
                        </div>
                        <a
                          href={`/admin/clients/${encodeURIComponent(app.id)}?tab=config#client-credentials`}
                          {...newTab}
                          aria-label={`查看${app.name || app.id}的应用配置（新标签页）`}
                        >
                          查看配置（新标签页）
                        </a>
                      </div>
                    ))}
                  </>
                ) : (
                  <p>已核实 {apps.length} 个受影响应用，均无待交付的凭据。</p>
                )}
              </div>
            </Panel>
          )}
        </div>
      </div>
      <div id="policy-changes" tabIndex={-1}>
        <PolicyChanges data={data} book={book} apps={apps} />
      </div>
      <Regression data={data} book={book} summary={regression} />
    </>
  );
}
