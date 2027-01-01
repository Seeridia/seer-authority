"use client";

import { usePathname, useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/workspace";
import { type Application, type Binding, type Book, effective, policyMinutes } from "@/lib/policy";
import { duration, options, Panel, type Snapshot, TableList } from "./blocks";
import styles from "./checks.module.css";
import { Status, Task } from "./common";
import { distinctLabel } from "./model";
import { type PolicyDraft, restorePolicy, samePolicy } from "./policy-draft";
import { affectedApps, denialRisk } from "./policy-impact";

export function denialMessage(
  { closed, noMembers }: ReturnType<typeof denialRisk>,
  apps: Application[],
) {
  const labels = (items: Application[]) =>
    items.map((app) => distinctLabel(app, apps)).join("」、「");
  return (
    (closed.length ? `发布后，所有人都将无法访问「${labels(closed)}」。` : "") +
    (noMembers.length
      ? `按当前成员范围，发布后所有现有账户都将无法访问「${labels(noMembers)}」。`
      : "")
  );
}

export function DenialRisk({ message }: { message: string }) {
  return (
    <div role="status" aria-atomic="true" className={message ? styles.risk : "sr-only"}>
      {message && (
        <>
          <Status tone="warning">所有访问都将被拒绝</Status>
          <p>{message}如需保留访问权限，请检查成员范围、允许规则和匹配顺序。</p>
        </>
      )}
    </div>
  );
}

export function DraftRisk({ data, book }: { data: Snapshot; book: Book }) {
  const apps = affectedApps(data.book, book, data.apps);
  return <DenialRisk message={denialMessage(denialRisk(data, book, apps), data.apps)} />;
}

export function PolicyConflict({ data, draft }: { data: Snapshot; draft: PolicyDraft }) {
  const pathname = usePathname();
  const params = useSearchParams().toString();
  return (
    <Panel title="策略已有新版本">
      <p role="alert">
        本页修改基于 v{draft.version}，当前已发布 v{data.version}。无法覆盖新版本。
        本页输入已保留，请先核对差异，再在新版上重新编辑。
      </p>
      <details className="sa-history">
        <summary>查看差异</summary>
        <PolicyChanges data={data} book={draft.book} apps={data.apps} />
      </details>
      <a
        href={params ? `${pathname}?${params}` : pathname}
        target="_blank"
        rel="noopener noreferrer"
      >
        在新标签页打开新版，保留本页输入
      </a>
    </Panel>
  );
}

function registrationChanges(previous: Binding, next: Binding) {
  const removed = previous.origins.filter((origin) => !next.origins.includes(origin));
  return [
    removed.length && `移除不再匹配回调地址的嵌入来源 ${removed.join("、")}`,
    previous.privateNetwork !== next.privateNetwork && "仅限私网访问",
    previous.mfa !== next.mfa && "每次登录都要双重验证",
    previous.minutes !== next.minutes && `会话上限缩短至 ${duration(next.minutes)}`,
    previous.fallback !== next.fallback && "未匹配策略时默认阻止",
  ]
    .filter(Boolean)
    .join("，");
}

export function PolicyHistory({
  data,
  dirty,
  restore,
}: {
  data: Snapshot;
  dirty: boolean;
  restore: (book: Book, base: PolicyDraft) => void;
}) {
  const [selection, select] = useState<{
    version: number;
    draft: ReturnType<typeof restorePolicy>;
  }>();
  const draft = selection?.draft;
  const unchanged = draft && samePolicy(draft.book, data.book);
  return (
    <details className="sa-history">
      <summary>已发布版本 · v{data.version}</summary>
      {dirty && <small>请先发布或放弃当前草稿，再恢复其他版本。</small>}
      {data.history.map((entry) => (
        <div className="sa-line" key={entry.version}>
          v{entry.version}　{new Date(entry.at).toLocaleString("zh-CN")}
          <button
            type="button"
            disabled={dirty || entry.version === data.version}
            onClick={() =>
              select({ version: entry.version, draft: restorePolicy(data, entry.book) })
            }
          >
            恢复为草稿
          </button>
        </div>
      ))}
      {selection && (
        <Task
          open
          wide
          title={`用 v${selection.version} 创建草稿？`}
          description={`当前使用 v${data.version}。恢复为草稿后，需重新检查影响并运行测试。`}
          close={() => select(undefined)}
        >
          {!draft ? (
            <Notice
              danger
              message="历史配置无法用于当前应用，请检查回调地址、登记的权限组和策略引用。"
            />
          ) : draft.version !== data.version ? (
            <PolicyConflict data={data} draft={draft} />
          ) : (
            <>
              <DraftRisk data={data} book={draft.book} />
              {draft.adjustments.length > 0 && (
                <div role="status" className={styles.risk}>
                  <Status tone="warning">已按当前应用登记调整历史设置</Status>
                  {draft.adjustments.map(({ app, previous, next }) => (
                    <p key={app.id}>
                      「{distinctLabel(app, data.apps)}」{registrationChanges(previous, next)}。
                    </p>
                  ))}
                </div>
              )}
              <PolicyChanges data={data} book={draft.book} apps={data.apps} />
              {unchanged && <Notice message="恢复结果与已发布的策略一致，无需创建草稿。" />}
            </>
          )}
          <div className="sa-buttons">
            <Button variant="outline" onClick={() => select(undefined)}>
              取消
            </Button>
            <Button
              disabled={!draft || unchanged || dirty || draft.version !== data.version}
              onClick={() => {
                if (!draft) return;
                restore(draft.book, draft);
                select(undefined);
              }}
            >
              创建草稿
            </Button>
          </div>
        </Task>
      )}
    </details>
  );
}

export function PolicyChanges({
  data,
  book,
  apps,
}: {
  data: Snapshot;
  book: Book;
  apps: Application[];
}) {
  const rows: { id: string; cells: string[] }[] = [];
  const publishedNames = new Map(data.book.rules.map((r) => [r.id, r.name]));
  const draftNames = new Map(book.rules.map((r) => [r.id, r.name]));
  function compare(kind: string, key: string, prev?: string, next?: string) {
    if ((prev ?? "") !== (next ?? ""))
      rows.push({ id: String(rows.length), cells: [kind, key, prev || "无", next || "无"] });
  }
  for (const a of apps) {
    const base = effective(data.book, a),
      draft = effective(book, a);
    const fields = (b: typeof base, names: Map<string, string>) => ({
      网络: a.private || b.privateNetwork ? "仅限私网" : "不限",
      双重验证: a.managed || b.mfa ? "每次登录" : "按账户设置",
      会话上限: duration(policyMinutes(a, b)),
      默认访问: b.fallback ? "允许" : "阻止",
      按登记的权限组放行: b.registeredGroup
        ? (data.groups.find((g) => g.key === a.group)?.name ?? a.group ?? "未设置")
        : "未启用",
      嵌入来源: b.origins.join("、"),
      策略顺序: b.order.map((id) => names.get(id) ?? id).join(" → "),
    });
    const before = fields(base, publishedNames),
      after = fields(draft, draftNames);
    const label = distinctLabel(a, data.apps);
    for (const key of Object.keys(before) as (keyof typeof before)[])
      compare(label, key, before[key], after[key]);
  }
  function conditions(src: Book) {
    const pool = new Map(options({ ...data, book: src }).map((x) => [x.id, x.name]));
    const values = (ids: string[]) => ids.map((id) => pool.get(id) ?? id).join("、");
    const result = new Map<string, Record<string, string>>();
    for (const rule of src.rules)
      result.set(`rule:${rule.id}`, {
        名称: rule.name,
        结果: rule.effect === "allow" ? "允许" : "阻止",
        满足任意一项: values(rule.include),
        必须全部满足: values(rule.require),
        排除: values(rule.exclude),
      });
    for (const group of src.sets)
      result.set(`set:${group.id}`, { 名称: group.name, 成员: values(group.members) });
    return result;
  }
  const before = conditions(data.book),
    after = conditions(book);
  for (const id of new Set([...before.keys(), ...after.keys()])) {
    const a = before.get(id),
      b = after.get(id);
    for (const key of Object.keys(a ?? b ?? {}))
      compare(b?.名称 ?? a?.名称 ?? id, key, a?.[key], b?.[key]);
  }
  return (
    <Panel title="策略变更明细">
      <TableList
        heads={["应用、策略或条件组", "字段", "已发布", "草稿"]}
        rows={rows}
        empty="此处列出的字段与已发布版本一致。"
      />
    </Panel>
  );
}
