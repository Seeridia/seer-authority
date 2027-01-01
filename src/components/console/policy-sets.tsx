"use client";

import { type ReactNode, useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { type Book, bookSchema } from "@/lib/policy";
import { options, Panel, Picker, type Snapshot, TableList, Title } from "./blocks";
import { Task } from "./common";
import { distinctLabel } from "./model";
import { DraftRisk, PolicyConflict } from "./policy-changes";
import { draftPolicy, draftSet, type PolicyDraft, policyReferences } from "./policy-draft";
import { type SetEdit, usePolicyInputs } from "./policy-workspace";
import { useDraftGuard } from "./use-draft-guard";

type ConditionSet = Book["sets"][number];

export function RuleSets({
  data,
  draft,
  update,
  children,
}: {
  data: Snapshot;
  draft?: PolicyDraft;
  update: (book: Book, base: PolicyDraft) => void;
  children: ReactNode;
}) {
  const [editor, setEditor] = usePolicyInputs().condition;
  // null closes the editor, undefined keeps the current edit.
  const [pending, setPending] = useState<SetEdit | null>();
  const field = useRef<HTMLInputElement>(null);
  const trigger = useRef<HTMLButtonElement | null>(null);
  const base = editor?.base ?? draft ?? data;
  const { book } = base;
  const row = editor?.row;
  const conflict = base.version !== data.version;
  const changed = !!editor && JSON.stringify(row) !== JSON.stringify(editor.original);
  const { bySet } = useMemo(() => policyReferences(book, data.apps), [book, data.apps]);
  const items = useMemo(
    () => options({ ...data, book }).filter((item) => !item.id.startsWith("set:")),
    [data, book],
  );
  const names = new Map(items.map((item) => [item.id, item.name]));
  const rules = (id: string) =>
    bySet
      .get(id)
      ?.rules.map((r) => r.name)
      .join("、") || "无";
  const apps = (id: string) =>
    bySet
      .get(id)
      ?.apps.map((app) => distinctLabel(app, data.apps))
      .join("、") || "无";
  const existing = book.sets.some((set) => set.id === row?.id);
  const candidate = row && draftSet(book, { ...row, name: row.name.trim() });
  const valid = candidate && bookSchema.safeParse(candidate).success;
  useDraftGuard(changed);
  useEffect(() => {
    if (row?.id) field.current?.focus();
    else trigger.current?.focus();
  }, [row?.id]);

  function switchTo(next: SetEdit | null) {
    if (changed) setPending(next);
    else setEditor(next ?? undefined);
  }
  function start(item: ConditionSet, button: HTMLButtonElement) {
    trigger.current = button;
    if (row?.id === item.id) {
      field.current?.focus();
      return;
    }
    switchTo({ base: draftPolicy(base, book), original: item, row: item });
  }
  if (conflict && !editor) return children;
  return (
    <>
      <Title title="条件组" sub="满足组内任一条件，即匹配该条件组。">
        <Button
          disabled={conflict}
          onClick={(event) =>
            start({ id: crypto.randomUUID(), members: [], name: "" }, event.currentTarget)
          }
        >
          新建条件组
        </Button>
      </Title>
      <Panel title="条件组目录">
        <TableList
          heads={["名称", "条件", "引用策略", "受影响应用", "操作"]}
          rows={book.sets.map((set) => ({
            id: set.id,
            cells: [
              set.name,
              set.members.map((id) => names.get(id) ?? id).join("、"),
              rules(set.id),
              apps(set.id),
              <button
                key="edit"
                type="button"
                disabled={conflict}
                onClick={(event) => start(set, event.currentTarget)}
              >
                编辑
              </button>,
            ],
          }))}
        />
      </Panel>
      {editor && row && candidate ? (
        <>
          {conflict && <PolicyConflict data={data} draft={draftPolicy(base, candidate)} />}
          <Panel title="编辑条件">
            {existing && (
              <div>
                <p>引用策略 · {rules(row.id)}</p>
                <p>受影响应用 · {apps(row.id)}</p>
              </div>
            )}
            <label>
              条件组名称
              <input
                ref={field}
                value={row.name}
                maxLength={90}
                onChange={(event) =>
                  setEditor({ ...editor, row: { ...row, name: event.target.value } })
                }
              />
            </label>
            <Picker
              key={row.id}
              items={items}
              value={row.members}
              change={(members) => setEditor({ ...editor, row: { ...row, members } })}
            />
            {changed && !valid && (
              <small role="status">
                请填写名称并选择 1 至 128 个条件。最多可创建 128 个条件组。
              </small>
            )}
            {changed && <DraftRisk data={data} book={candidate} />}
            <div className="sa-buttons">
              <Button variant="outline" onClick={() => switchTo(null)}>
                取消
              </Button>
              {existing && row.members !== editor.original.members && (
                <Button
                  variant="outline"
                  onClick={() =>
                    setEditor({
                      ...editor,
                      row: { ...row, members: editor.original.members },
                    })
                  }
                >
                  恢复原成员范围
                </Button>
              )}
              <Button
                disabled={conflict || !changed || !valid}
                onClick={() => {
                  update(candidate, base);
                  setEditor(undefined);
                }}
              >
                保存到草稿
              </Button>
              {existing && (
                <Button
                  variant="outline"
                  disabled={conflict || changed || bySet.has(row.id)}
                  onClick={() => {
                    update({ ...book, sets: book.sets.filter((set) => set.id !== row.id) }, base);
                    setEditor(undefined);
                  }}
                >
                  删除
                </Button>
              )}
            </div>
          </Panel>
        </>
      ) : (
        children
      )}
      <Task
        open={pending !== undefined}
        title="放弃本次编辑？"
        description="条件组的更改尚未加入草稿，放弃后将丢失本次输入。"
        close={() => setPending(undefined)}
      >
        <div className="sa-buttons">
          <Button variant="outline" onClick={() => setPending(undefined)}>
            继续编辑
          </Button>
          <Button
            variant="destructive"
            onClick={() => {
              setEditor(pending ?? undefined);
              setPending(undefined);
            }}
          >
            放弃编辑
          </Button>
        </div>
      </Task>
    </>
  );
}
