"use client";
import { useSearchParams } from "next/navigation";
import { useEffect, useMemo, useRef, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/workspace";
import {
  type Application,
  type Binding,
  type Book,
  bookSchema,
  effective,
  type Rule,
} from "@/lib/policy";
import { options, Panel, Picker, type Snapshot, TableList, Tabs, Title } from "./blocks";
import { Review, Tests } from "./checks";
import styles from "./checks.module.css";
import { Status, Task } from "./common";
import { distinctLabel } from "./model";
import { DraftRisk, PolicyConflict, PolicyHistory } from "./policy-changes";
import {
  bind,
  draftPolicy,
  hasAccessPath,
  type PolicyDraft,
  policyReferences,
  samePolicy,
} from "./policy-draft";
import { PolicyOrder } from "./policy-order";
import { RuleSets } from "./policy-sets";
import { usePolicyInputs } from "./policy-workspace";
import { RuleEditor } from "./rule-editor";
import { useDraftGuard } from "./use-draft-guard";

const fresh = (): Rule => ({
  id: crypto.randomUUID(),
  name: "",
  effect: "allow",
  include: [],
  require: [],
  exclude: [],
});
function DefaultAccess({
  data,
  update,
  edit,
}: {
  edit: boolean;
  data: Snapshot;
  update: (b: Book) => void;
}) {
  return (
    <div className="sa-split">
      <Panel title="应用">
        {edit && (
          <p>勾选并发布后，已启用的账户在没有匹配策略时可访问这些应用，仍须满足登录条件。</p>
        )}
        {data.apps.map((a) => {
          const item = effective(data.book, a);
          const restricted = a.private || item.privateNetwork || item.mfa || item.order.length > 0;
          const state =
            !a.enabled || a.unavailable
              ? "未启用"
              : !item.fallback
                ? "受限"
                : restricted
                  ? "有条件访问"
                  : "可访问";
          const label = (
            <div>
              {a.name}
              <small>
                {a.managed
                  ? "管理应用不支持默认访问"
                  : !a.enabled || a.unavailable
                    ? "应用不可用"
                    : item.fallback
                      ? "已启用默认访问"
                      : "未启用默认访问"}
              </small>
            </div>
          );
          if (!edit || a.managed)
            return (
              <div className="sa-line" key={a.id}>
                {label}
                <Status
                  tone={
                    state === "可访问" ? "success" : state === "有条件访问" ? "warning" : "muted"
                  }
                >
                  {state}
                </Status>
              </div>
            );
          return (
            <label key={a.id}>
              <input
                type="checkbox"
                checked={item.fallback}
                onChange={(e) => update(bind(data.book, { ...item, fallback: e.target.checked }))}
              />
              {label}
            </label>
          );
        })}
      </Panel>
      <DecisionOrder />
    </div>
  );
}
export function Security({
  app,
  b,
  change,
}: {
  app: Application;
  b: Binding;
  change: (item: Binding) => void;
}) {
  return (
    <div className="sa-split">
      <Panel title="登录条件">
        <label>
          <input
            type="checkbox"
            checked={b.privateNetwork}
            disabled={app.private}
            onChange={(e) => change({ ...b, privateNetwork: e.target.checked })}
          />
          仅限私网
        </label>
        <label>
          <input
            type="checkbox"
            checked={b.mfa}
            disabled={app.managed}
            onChange={(e) => change({ ...b, mfa: e.target.checked })}
          />
          每次登录都需要双重验证
        </label>
        <label>
          会话上限（分钟）
          <input
            type="number"
            min={5}
            max={app.managed ? 30 : 10080}
            value={b.minutes || ""}
            onChange={(e) => change({ ...b, minutes: Number(e.target.value) })}
          />
        </label>
        <small>
          可设置 5 分钟至 {app.managed ? "30 分钟" : "7 天"}
          。会话不能超过账户登录有效期。应用要求私网或双重验证时，会话最长 30 分钟。
        </small>
      </Panel>
      <Panel title="撤销访问">
        <p>应用后端须在处理每次受保护的请求前复核访问权限。无法复核时，请停止显示管理数据。</p>
        <a href={`/admin/clients/${app.id}?tab=members`}>查看用户与会话</a>
      </Panel>
    </div>
  );
}
export function Policies({
  data,
  page,
  app,
  initial = "simple",
  finish,
}: {
  data: Snapshot;
  page: string;
  app?: Application;
  initial?: string;
  finish?: () => void;
}) {
  const [editDefault, setEditDefault] = useState(false);
  // Server reads may normalize field order. Only a local edit owns a draft.
  const inputs = usePolicyInputs();
  const [draft, setDraft] = inputs.draft;
  const [previous, setPrevious] = inputs.previous;
  const [discarded, setDiscarded] = inputs.discarded;
  const { book, version } = draft ?? data;
  const dirty = !!draft;
  function update(next: Book, base: PolicyDraft = draft ?? data) {
    if (base.version !== data.version || samePolicy(next, book)) return;
    const reset = samePolicy(next, data.book);
    setPrevious(reset ? undefined : draft);
    setDiscarded(reset ? draft : undefined);
    setDraft(reset ? undefined : draftPolicy(base, next));
  }
  const [view = initial, open] = inputs.view;
  const query = useSearchParams();
  const found =
    page === "policies" ? data.book.rules.find((r) => r.id === query.get("rule")) : undefined;
  const [editor, edit] = inputs.rule;
  // Consume a deep link once. A later refresh must not reopen an editor over a draft.
  useEffect(() => {
    if (editor === undefined) {
      edit(found && !draft ? { rule: found, base: draftPolicy(data, data.book) } : null);
    }
  }, [found, editor, edit, data, draft]);
  const [review, preview] = useState(false);
  const [test, testing] = useState(false);
  const [selected = app?.id ?? "", select] = inputs.selected;
  const [mode, simple] = useState("");
  const [discardConflict, askDiscardConflict] = useState(false);
  const current = data.apps.find((x) => x.id === selected);
  const snapshot = useMemo(() => ({ ...data, book }), [data, book]);
  const usage = useMemo(() => policyReferences(book, data.apps), [book, data.apps]);
  // Private copies may keep their original name. A reference must still identify
  // the intended rule when both versions are offered for a third application.
  function ruleName(rule: Rule) {
    const label = distinctLabel(rule, book.rules);
    if (label === rule.name) return label;
    const refs = usage.byRule.get(rule.id) ?? [];
    const [first] = refs;
    const scope = !first
      ? "未引用"
      : refs.length > 1
        ? `${distinctLabel(first, data.apps)} 等 ${refs.length} 个应用`
        : distinctLabel(first, data.apps);
    return `${label} · ${scope}`;
  }
  const pool = useMemo(() => options(snapshot), [snapshot]);
  const labels = useMemo(() => new Map(pool.map((item) => [item.id, item.name])), [pool]);
  const nameConditions = (ids: string[]) => ids.map((id) => labels.get(id) ?? id).join("、");
  const testButton = useRef<HTMLButtonElement>(null);
  const reviewButton = useRef<HTMLButtonElement>(null);
  const editTrigger = useRef<string | null>(found ? `policy-catalog-${found.id}` : null);
  const undoButton = useRef<HTMLButtonElement>(null);
  const discardButton = useRef<HTMLButtonElement>(null);
  const focusNextAction = useRef(false);
  useEffect(() => {
    if (!focusNextAction.current) return;
    focusNextAction.current = false;
    (dirty ? discardButton : undoButton).current?.focus();
  }, [dirty]);
  const activePage = review ? "review" : test ? "test" : editor ? "edit" : "list";
  const last = useRef(activePage);
  useDraftGuard(dirty || !!mode);
  useEffect(() => {
    if (last.current === activePage) return;
    const from = last.current;
    last.current = activePage;
    if (activePage === "list") {
      if (from === "edit" && found) {
        const url = new URL(window.location.href);
        url.searchParams.delete("rule");
        window.history.replaceState(window.history.state, "", url);
      }
      const target =
        from === "test"
          ? testButton.current
          : from === "review"
            ? reviewButton.current
            : editTrigger.current
              ? document.getElementById(editTrigger.current)
              : null;
      if (target && !target.matches(":disabled")) {
        target.focus({ preventScroll: true });
        target.scrollIntoView({ block: "nearest" });
      }
      return;
    }
    const heading = document.querySelector<HTMLElement>(".sa-policy-stage");
    if (heading) {
      heading.focus();
      heading.scrollIntoView({ block: "start" });
    }
  }, [activePage, found]);
  function startTest() {
    testing(true);
  }
  function startEdit(rule: Rule, trigger: string) {
    editTrigger.current = trigger;
    edit({ rule, base: draftPolicy(draft ?? data, book) });
  }
  const b = current && effective(book, current);
  const change = (v: Binding) => update(bind(book, v));
  const valid =
    bookSchema.safeParse(book).success &&
    book.apps.every(
      (a) => a.minutes <= (data.apps.find((x) => x.id === a.clientId)?.managed ? 30 : 10080),
    );
  function published() {
    setDraft(undefined);
    setPrevious(undefined);
    setDiscarded(undefined);
    preview(false);
    simple("");
    edit(null);
    finish?.();
  }
  if (review)
    return (
      <div className="sa-stack sa-policy-stage" tabIndex={-1}>
        <Review
          data={data}
          book={book}
          version={version}
          back={() => preview(false)}
          done={published}
        />
      </div>
    );
  if (test)
    return (
      <div className="sa-stack sa-policy-stage" tabIndex={-1}>
        <Tests
          data={data}
          book={book}
          version={version}
          back={() => testing(false)}
          initialApp={
            app?.id ?? (view === "advanced" || view === "simple" ? current?.id : undefined)
          }
        />
      </div>
    );
  if (editor)
    return (
      <div className="sa-stack sa-policy-stage" tabIndex={-1}>
        <RuleEditor
          editor={editor}
          change={edit}
          app={view === "catalog" ? undefined : current}
          data={data}
          cancel={() => edit(null)}
          published={published}
          save={(next) => {
            update(next, editor.base);
            edit(null);
          }}
        />
      </div>
    );
  const conflict =
    draft && version !== data.version ? (
      <>
        <PolicyConflict data={data} draft={draft} />
        <Button className="self-start" variant="outline" onClick={() => askDiscardConflict(true)}>
          放弃草稿并加载新版
        </Button>
        <Task
          open={discardConflict}
          title="放弃本页草稿？"
          description="放弃后将加载已发布的新版本，本页修改无法还原。"
          close={() => askDiscardConflict(false)}
        >
          <div className="sa-buttons">
            <Button variant="outline" onClick={() => askDiscardConflict(false)}>
              保留草稿
            </Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDraft(undefined);
                setPrevious(undefined);
                setDiscarded(undefined);
                simple("");
                askDiscardConflict(false);
              }}
            >
              放弃并加载新版
            </Button>
          </div>
        </Task>
      </>
    ) : null;
  const changes = dirty ? (
    <>
      <DraftRisk data={data} book={book} />
      <div className="sa-actions">
        <span role="status">本页草稿 · 尚未发布</span>
        {!valid && <small>请检查名称、匹配条件和会话上限。</small>}
        {previous && (
          <Button
            variant="ghost"
            onClick={() => {
              setDraft(previous);
              setPrevious(undefined);
              simple("");
              discardButton.current?.focus();
            }}
          >
            撤销上一步
          </Button>
        )}
        <Button
          ref={discardButton}
          variant="outline"
          onClick={() => {
            focusNextAction.current = true;
            setDiscarded(draft);
            setDraft(undefined);
            simple("");
          }}
        >
          放弃更改
        </Button>
        <Button ref={testButton} variant="outline" disabled={!valid || !!mode} onClick={startTest}>
          测试草稿
        </Button>
        <Button ref={reviewButton} disabled={!valid || !!mode} onClick={() => preview(true)}>
          检查影响
        </Button>
      </div>
    </>
  ) : discarded && !mode ? (
    <div className={discarded.version === data.version ? "sa-actions" : "sa-stack"}>
      {discarded.version === data.version ? (
        <>
          <span role="status">已恢复到已发布版本，仍可找回本页草稿。</span>
          <Button
            ref={undoButton}
            variant="outline"
            onClick={() => {
              focusNextAction.current = true;
              setDraft(discarded);
              setDiscarded(undefined);
            }}
          >
            恢复草稿
          </Button>
        </>
      ) : (
        <PolicyConflict data={data} draft={discarded} />
      )}
      <Button variant="ghost" onClick={() => setDiscarded(undefined)}>
        关闭
      </Button>
    </div>
  ) : null;
  if (page === "sets")
    return (
      <RuleSets data={data} draft={draft} update={update}>
        {conflict ?? changes}
      </RuleSets>
    );
  if (conflict) return conflict;
  if (view === "default")
    return (
      <>
        <Title title="新账户可以访问哪些应用？" sub="账户已启用，未加入权限组。">
          <Button variant="outline" onClick={() => setEditDefault(!editDefault)}>
            {editDefault ? "完成编辑" : "修改默认访问"}
          </Button>
          <Button
            variant="outline"
            onClick={() => {
              setEditDefault(false);
              open("catalog");
            }}
          >
            返回目录
          </Button>
        </Title>
        <DefaultAccess edit={editDefault} data={snapshot} update={update} />
        {changes}
      </>
    );
  if (!app && view === "catalog") {
    const defaults = data.apps.filter((a) => usage.bindings.get(a.id)?.fallback);
    const manage = (id = "") => {
      select(id);
      open("advanced");
    };
    return (
      <>
        <Title title="访问策略">
          {data.apps.length ? (
            <Button id="create-policy" onClick={() => startEdit(fresh(), "create-policy")}>
              创建策略
            </Button>
          ) : (
            <a href="/admin/setup?new=1" className="sa-primary">
              添加应用
            </a>
          )}
        </Title>
        {!data.apps.length && <Notice message="请先添加应用，再为它设置访问策略。" />}
        <Panel
          title="新账户如何获得访问权限"
          action={
            <button type="button" onClick={() => open("default")}>
              管理默认策略
            </button>
          }
        >
          <div className={`sa-graph ${styles.graph}`}>
            <button type="button" onClick={() => open("default")}>
              注册成功<small>所有注册方式</small>
            </button>
            <button type="button" onClick={() => open("default")}>
              默认访问<small>未匹配策略时适用</small>
            </button>
            <button
              type="button"
              onClick={() => manage(defaults.length === 1 ? defaults[0]?.id : "")}
            >
              {defaults.length === 1 && defaults[0]
                ? distinctLabel(defaults[0], data.apps)
                : `${defaults.length} 个应用`}
              <small>{defaults.length ? "已启用默认访问" : "尚未启用默认访问"}</small>
            </button>
            <button
              ref={!dirty ? testButton : undefined}
              type="button"
              disabled={!valid}
              onClick={startTest}
            >
              检查访问条件<small>通过后进入</small>
            </button>
          </div>
        </Panel>
        <section className={`sa-catalog sa-panel ${styles.catalog}`}>
          <header>
            <h2>策略目录</h2>
            <div className="sa-buttons">
              {data.apps.length > 0 && (
                <button type="button" onClick={() => manage()}>
                  按应用管理
                </button>
              )}
              <button
                type="button"
                ref={!dirty ? reviewButton : undefined}
                disabled={!valid}
                onClick={() => preview(true)}
              >
                预览访问影响
              </button>
            </div>
          </header>
          <TableList
            heads={["策略", "范围", "匹配条件", "引用", "结果"]}
            rows={[
              {
                id: "system:base",
                cells: [
                  <button type="button" key="default" onClick={() => open("default")}>
                    默认访问
                  </button>,
                  "系统默认",
                  "账户已启用且未匹配其他策略",
                  `${defaults.length} 个应用`,
                  <Status key="allow" tone={defaults.length ? "success" : "muted"}>
                    {defaults.length ? "允许" : "未启用"}
                  </Status>,
                ],
              },
              ...book.rules.map((r) => {
                const refs = usage.byRule.get(r.id) ?? [];
                const target = refs[0];
                return {
                  id: r.id,
                  cells: [
                    <button
                      key="edit"
                      id={`policy-catalog-${r.id}`}
                      type="button"
                      onClick={() => {
                        startEdit(r, `policy-catalog-${r.id}`);
                      }}
                    >
                      {distinctLabel(r, book.rules)}
                    </button>,
                    refs.length > 1
                      ? "共享"
                      : target
                        ? `${distinctLabel(target, data.apps)} 专用`
                        : "未引用",
                    <div key="conditions">
                      {nameConditions(r.include)}
                      {!!r.require.length && <small>还需满足 · {nameConditions(r.require)}</small>}
                      {!!r.exclude.length && <small>跳过 · {nameConditions(r.exclude)}</small>}
                    </div>,
                    `${refs.length} 个应用`,
                    <Status key="result" tone={r.effect === "allow" ? "success" : "destructive"}>
                      {verdictLabel(r)}
                    </Status>,
                  ],
                };
              }),
            ]}
          />
        </section>
        <Notice message="应用按顺序检查策略，首条匹配即生效。未匹配且未启用默认访问时，拒绝访问。" />
        <PolicyHistory data={data} dirty={dirty} restore={update} />
        {changes}
      </>
    );
  }
  const appChooser = !app && (
    <Title title="应用策略">
      <div className="sa-buttons">
        <select
          aria-label="应用"
          value={selected}
          onChange={(e) => {
            select(e.target.value);
            simple("");
          }}
        >
          <option value="">请选择应用</option>
          {data.apps.map((a) => (
            <option key={a.id} value={a.id}>
              {distinctLabel(a, data.apps)}
            </option>
          ))}
        </select>
        <Button
          variant="outline"
          onClick={() => {
            simple("");
            open("catalog");
          }}
        >
          返回目录
        </Button>
      </div>
    </Title>
  );
  if (!current || !b)
    return (
      <>
        {appChooser}
        <Notice message="请选择应用，查看或调整它的访问策略。" />
        {changes}
      </>
    );
  const rules = b.order.flatMap((id) => usage.rules.get(id) ?? []);
  const complex =
    rules.length > 1 ||
    rules.some(
      (r) =>
        r.effect === "deny" ||
        r.require.length ||
        r.exclude.length ||
        r.include.some((k) => k.startsWith("set:")) ||
        (usage.byRule.get(r.id)?.length ?? 0) > 1,
    ) ||
    !!(rules.length && b.fallback);
  const original = rules[0];
  const scope =
    mode ||
    (b.registeredGroup
      ? "指定权限组"
      : b.fallback || original?.include.includes("everyone")
        ? "所有已注册用户"
        : original
          ? original.include[0]?.startsWith("group:")
            ? "指定权限组"
            : "指定用户"
          : "不允许访问");
  const chosen = mode
    ? []
    : b.registeredGroup
      ? [`group:${current.group}`]
      : (original?.include ?? []);
  const groupName = data.groups.find((group) => group.key === current.group)?.name ?? current.group;
  const isMixed = original && new Set(original.include.map((c) => c.split(":")[0])).size > 1;
  const applySimple = (label: string, ids: string[]) => {
    const limited = label.startsWith("指定");
    // An empty picker is incomplete, never a request to revoke access.
    if (limited && !ids.length) {
      simple(label);
      return;
    }
    simple("");
    if (limited && b.registeredGroup && ids.length === 1 && ids[0] === `group:${current.group}`)
      return;
    if (
      original &&
      limited &&
      ids.length === original.include.length &&
      ids.every((id) => original.include.includes(id))
    )
      return;
    if (!original && !limited && !b.registeredGroup && b.fallback === (label === "所有已注册用户"))
      return;
    const item: Binding = { ...b, fallback: label === "所有已注册用户", order: [] };
    if (item.registeredGroup) item.registeredGroup = false;
    let next = book.rules;
    if (limited) {
      const priorScope = original?.include[0]?.startsWith("group:") ? "指定权限组" : "指定用户";
      const generated = (s: string) => `${current.name} · ${s}`.slice(0, 90);
      const rule = {
        ...(original ?? fresh()),
        name:
          original && original.name !== generated(priorScope) ? original.name : generated(label),
        include: ids,
      };
      next = original ? next.map((r) => (r.id === rule.id ? rule : r)) : [...next, rule];
      item.order = [rule.id];
    } else if (original && !data.book.rules.some((r) => r.id === original.id)) {
      // Disabling a saved rule for one app must not delete it from the catalog.
      next = next.filter((r) => r.id !== original.id);
    }
    update(bind({ ...book, rules: next }, item));
  };
  return (
    <>
      {appChooser}
      {view === "security" ? (
        <Security app={current} b={b} change={change} />
      ) : (
        <>
          <Tabs
            value={view === "simple" ? "简单配置" : "高级策略"}
            items={["简单配置", "高级策略"]}
            onChange={(v) => {
              if (v === "高级策略") simple("");
              open(v === "简单配置" ? "simple" : "advanced");
            }}
          />
          <div className="sa-split">
            <Panel
              title={view === "simple" ? "谁能访问" : "策略顺序"}
              action={
                view !== "simple" && (
                  <Button id="policy-create" onClick={() => startEdit(fresh(), "policy-create")}>
                    添加策略
                  </Button>
                )
              }
            >
              {current.managed && (
                <Notice
                  message={
                    groupName
                      ? `仅「${groupName}」中已验证邮箱的成员可访问，还需完成双重验证。以下规则只能缩小范围。`
                      : "此管理应用未指定权限组，暂时无人可访问。"
                  }
                />
              )}
              {view === "simple" ? (
                complex || isMixed ? (
                  <Notice message="简单配置无法完整显示当前规则。请切换到「高级策略」修改。" />
                ) : (
                  <>
                    {["所有已注册用户", "指定用户", "指定权限组", "不允许访问"].map((label) => (
                      <label key={label}>
                        <input
                          type="radio"
                          name="scope"
                          checked={scope === label}
                          disabled={current.managed && label === "所有已注册用户"}
                          onChange={() => applySimple(label, [])}
                        />
                        {label}
                      </label>
                    ))}
                    {scope.startsWith("指定") && (
                      <Picker
                        key={scope}
                        items={pool.filter((x) =>
                          x.id.startsWith(scope === "指定用户" ? "user:" : "group:"),
                        )}
                        value={chosen}
                        change={(ids) => applySimple(scope, ids)}
                      />
                    )}
                    {mode ? (
                      <div className="sa-buttons">
                        <p role="status">至少选择一项，或选「不允许访问」来关闭访问。</p>
                        <Button variant="outline" onClick={() => simple("")}>
                          取消选择
                        </Button>
                      </div>
                    ) : (
                      <p>修改会保留在本页草稿中。发布后生效。</p>
                    )}
                  </>
                )
              ) : (
                <PolicyOrder
                  key={current.id}
                  app={current}
                  data={snapshot}
                  rules={rules}
                  before={draft?.orderBefore?.get(current.id)}
                  describe={nameConditions}
                  ruleName={ruleName}
                  edit={startEdit}
                  change={change}
                />
              )}
            </Panel>
            <Panel title={dirty ? "草稿中的访问范围" : "已发布的访问范围"}>
              {current.managed && groupName && <p>限「{groupName}」中已验证邮箱的成员</p>}
              {!mode && !hasAccessPath(book, current) && (
                <p>
                  <Status tone="warning">无人可访问</Status> 此应用没有能放行用户的配置。
                </p>
              )}
              {rules.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  disabled={!!mode}
                  id={`policy-detail-${r.id}`}
                  onClick={() => startEdit(r, `policy-detail-${r.id}`)}
                >
                  {ruleName(r)} · {verdictLabel(r)} · {usage.byRule.get(r.id)?.length ?? 0} 个应用
                </button>
              ))}
              <p>
                {b.fallback
                  ? "未匹配时允许已启用账户"
                  : b.registeredGroup
                    ? "按已登记的权限组判断"
                    : "未匹配时拒绝访问"}
              </p>
              <h2>登录条件</h2>
              <p>
                {current.private || b.privateNetwork ? "仅限私网" : "不限网络"} ·{" "}
                {current.managed || b.mfa ? "本次双重验证" : "按账户设置验证"}
              </p>
              {!dirty && (
                <Button ref={testButton} variant="outline" disabled={!!mode} onClick={startTest}>
                  测试已发布策略
                </Button>
              )}
            </Panel>
          </div>
        </>
      )}
      {changes}
    </>
  );
}
const verdictLabel = (rule: Rule) => (rule.effect === "allow" ? "允许" : "阻止");

export function DecisionOrder() {
  return (
    <Panel title="判断顺序">
      <p>01　检查账户、应用和登录条件</p>
      <p>02　按顺序检查专用和共享策略，以首条匹配结果为准</p>
      <p>03　均未匹配时，检查默认访问</p>
      <Notice message="普通应用未匹配任何策略时，只有开启默认访问才允许进入。" />
    </Panel>
  );
}
