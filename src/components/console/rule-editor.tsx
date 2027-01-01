"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/workspace";
import { type Application, type Book, bookSchema, effective, type Rule } from "@/lib/policy";
import { options, Panel, Picker, type Snapshot, Tabs, Title } from "./blocks";
import { Review } from "./checks";
import { Task } from "./common";
import { distinctLabel } from "./model";
import { DraftRisk, PolicyConflict } from "./policy-changes";
import { draftPolicy, draftRule, type PolicyDraft, policyReferences } from "./policy-draft";
import type { RuleEdit } from "./policy-workspace";
import { useDraftGuard } from "./use-draft-guard";

const headings = {
  include: "满足任意一项",
  require: "必须全部满足",
  exclude: "命中时跳过本条",
};

export function RuleEditor({
  data,
  editor,
  change,
  app,
  save,
  published,
  cancel,
}: {
  data: Snapshot;
  editor: RuleEdit;
  change: (value: RuleEdit) => void;
  app?: Application;
  save: (value: Book) => void;
  published: () => void;
  cancel: () => void;
}) {
  const { base, rule, row = rule, scope = app ? "copy" : "", targetId = "" } = editor;
  const { book } = base;
  const conflict = base.version !== data.version;
  const set = (row: Rule) => change({ ...editor, row });
  const usage = useMemo(() => policyReferences(book, data.apps), [book, data.apps]);
  const existing = usage.rules.has(rule.id);
  const refs = usage.byRule.get(rule.id) ?? [];
  const shared = refs.length > 1;
  const [copyId] = useState(() => crypto.randomUUID());
  const targetNeeded = !existing || (shared && scope === "copy");
  const targets = existing ? refs : data.apps;
  const target = targetNeeded
    ? (app ?? targets.find((x) => x.id === targetId))
    : shared
      ? undefined
      : refs[0];
  const binding = target && effective(book, target);
  const selected = target && distinctLabel(target, data.apps);
  const [preview, review] = useState<PolicyDraft>();
  const previewButton = useRef<HTMLButtonElement>(null);
  const cancelButton = useRef<HTMLButtonElement>(null);
  const summary = useRef<HTMLDivElement>(null);
  const returning = useRef(false);
  const { picker } = editor;
  const field = picker?.field;
  const closePicker = () => change({ ...editor, picker: undefined });
  const items = useMemo(() => options({ ...data, book }), [data, book]);
  const labels = new Map(items.map((item) => [item.id, item.name]));
  const [discard, askDiscard] = useState(false);
  const membershipChanged =
    row.effect !== rule.effect ||
    row.include.join() !== rule.include.join() ||
    row.require.join() !== rule.require.join() ||
    row.exclude.join() !== rule.exclude.join();
  const edited = membershipChanged || row.name.trim() !== rule.name;
  const changed =
    edited || row.name !== rule.name || !!targetId || (shared && scope !== (app ? "copy" : ""));
  const missing = !row.name.trim()
    ? "请填写策略名称。"
    : !row.include.length
      ? "请在「满足任意一项」中至少选择一个条件。"
      : shared && !scope
        ? "请选择要修改的应用范围。"
        : targetNeeded && !binding
          ? "请选择适用应用。"
          : "";
  const candidate =
    (targetNeeded && !binding) || (shared && !scope)
      ? undefined
      : draftRule(
          book,
          { ...row, name: row.name.trim() },
          targetNeeded ? binding : undefined,
          copyId,
        );
  const invalid = edited && !missing && candidate && !bookSchema.safeParse(candidate).success;
  const ready = edited && !missing && !invalid && !conflict && !!candidate;
  useDraftGuard(changed || (!!picker && picker.values.join() !== row[picker.field].join()));
  useEffect(() => {
    if (preview) {
      summary.current?.focus();
      summary.current?.scrollIntoView({ block: "start" });
    } else if (returning.current) {
      returning.current = false;
      (conflict ? cancelButton : previewButton).current?.focus();
    }
  }, [preview, conflict]);
  function prepare(check: boolean) {
    if (!ready || !candidate) return;
    if (check) review(draftPolicy(base, candidate));
    else save(candidate);
  }
  if (preview)
    return (
      <div ref={summary} className="sa-stack sa-policy-stage" tabIndex={-1}>
        <Review
          data={data}
          {...preview}
          back={() => {
            returning.current = true;
            review(undefined);
          }}
          done={published}
        />
      </div>
    );
  return (
    <>
      <Title
        title={!existing ? "创建策略" : shared ? "编辑共享策略" : "编辑策略"}
        sub={`${selected ? `${selected} · ` : ""}基于 v${base.version} · 未发布`}
      >
        <Button
          ref={cancelButton}
          variant="outline"
          onClick={() => (changed ? askDiscard(true) : cancel())}
        >
          {changed ? "取消编辑" : "返回"}
        </Button>
      </Title>
      {conflict && <PolicyConflict data={data} draft={draftPolicy(base, candidate ?? book)} />}
      {existing && !refs.length && (
        <Notice message="当前没有应用引用此策略。修改并发布后，仍需从应用的访问控制中引用它。" />
      )}
      {shared && (
        <Panel title="要修改哪些应用？">
          <p>当前引用 · {refs.map((x) => distinctLabel(x, data.apps)).join("、")}</p>
          <label>
            <input
              name="rule-scope"
              type="radio"
              checked={scope === "copy"}
              onChange={() => change({ ...editor, scope: "copy" })}
            />
            {app
              ? `只为「${distinctLabel(app, data.apps)}」创建并修改副本`
              : "只修改一个应用，创建独立副本"}
          </label>
          <label>
            <input
              name="rule-scope"
              type="radio"
              checked={scope === "all"}
              onChange={() => change({ ...editor, scope: "all" })}
            />
            修改原策略，影响全部 {refs.length} 个应用
          </label>
        </Panel>
      )}
      <div className="sa-split">
        <Panel title="匹配条件">
          {targetNeeded && !app && (
            <label>
              适用应用
              <select
                value={targetId}
                onChange={(e) => change({ ...editor, targetId: e.target.value })}
                required
              >
                <option value="">请选择应用</option>
                {targets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {distinctLabel(a, data.apps)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <label>
            策略名称
            <input
              value={row.name}
              required
              maxLength={90}
              onChange={(e) => set({ ...row, name: e.target.value })}
            />
          </label>
          <Tabs
            items={["允许", "阻止"]}
            value={row.effect === "allow" ? "允许" : "阻止"}
            onChange={(x) => set({ ...row, effect: x === "允许" ? "allow" : "deny" })}
          />
          {(Object.keys(headings) as (keyof typeof headings)[]).map((k) => (
            <div className="sa-line" key={k}>
              <div>
                <strong id={`rule-${k}`}>{headings[k]}</strong>
                <p>{row[k].map((i) => labels.get(i) ?? i).join("、") || "未选择"}</p>
              </div>
              <button
                type="button"
                aria-describedby={`rule-${k}`}
                onClick={() => change({ ...editor, picker: { field: k, values: row[k] } })}
              >
                选择条件
              </button>
            </div>
          ))}
        </Panel>
        <Panel title="规则说明">
          {binding && target ? (
            <p>
              {target.private || binding.privateNetwork ? "仅限私网" : "不限网络"} ·{" "}
              {target.managed || binding.mfa ? "本次登录需要双重验证" : "按账户设置验证"}
            </p>
          ) : !existing ? (
            <p>新策略会排在所选应用的现有策略之后。</p>
          ) : (
            shared && <p>各应用保留自己的登录要求和策略顺序。</p>
          )}
          {target?.managed && <p>用户还须属于已登记的权限组并已验证邮箱。</p>}
          {!existing && binding?.registeredGroup && (
            <p>添加后，已登记的组员也须匹配允许策略才能访问。</p>
          )}
          {binding && !existing && binding.order.length > 0 && (
            <p>这条策略将排在第 {binding.order.length + 1} 位。</p>
          )}
          <p>
            如果这条策略最先匹配，将{row.effect === "allow" ? "允许" : "阻止"}
            访问，不再检查后续策略。
          </p>
          <Notice message="命中排除条件只会跳过这条策略。要拒绝访问，请将阻止规则移到允许规则之前。" />
          {candidate && (existing || row.include.length > 0 || row.effect === "deny") && (
            <DraftRisk data={data} book={candidate} />
          )}
          {existing && membershipChanged && (
            <Button
              variant="ghost"
              onClick={() => {
                set({
                  ...row,
                  effect: rule.effect,
                  include: rule.include,
                  require: rule.require,
                  exclude: rule.exclude,
                });
              }}
            >
              恢复原成员范围
            </Button>
          )}
          {invalid && (
            <Notice danger message="无法保存草稿。请检查策略名称、条件数量和应用的策略上限。" />
          )}
          {edited && missing && <small role="status">{missing}</small>}
          <div className="sa-buttons">
            <Button variant="outline" disabled={!ready} onClick={() => prepare(false)}>
              加入草稿
            </Button>
            <Button ref={previewButton} disabled={!ready} onClick={() => prepare(true)}>
              预览影响
            </Button>
          </div>
        </Panel>
      </div>
      <Task
        open={discard}
        title="放弃本次编辑？"
        description="此处修改的策略尚未加入草稿。之前的草稿不会改变。"
        close={() => askDiscard(false)}
      >
        <div className="sa-buttons">
          <Button variant="outline" onClick={() => askDiscard(false)}>
            继续编辑
          </Button>
          <Button variant="destructive" onClick={cancel}>
            放弃编辑
          </Button>
        </div>
      </Task>
      <Task
        title="选择条件"
        description={field ? headings[field] : ""}
        open={!!field}
        close={closePicker}
      >
        {picker && (
          <Picker
            items={items}
            value={picker.values}
            change={(values) => change({ ...editor, picker: { ...picker, values } })}
          />
        )}
        <div className="sa-buttons">
          <Button variant="outline" onClick={closePicker}>
            取消
          </Button>
          <Button
            onClick={() => {
              if (picker)
                change({
                  ...editor,
                  row: { ...row, [picker.field]: picker.values },
                  picker: undefined,
                });
            }}
          >
            完成
          </Button>
        </div>
      </Task>
    </>
  );
}
