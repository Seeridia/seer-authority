"use client";
import { Ellipsis, GripVertical } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/workspace";
import {
  type Application,
  type Binding,
  type Book,
  bookSchema,
  effective,
  type Rule,
  warnings,
} from "@/lib/policy";
import { options, Panel, Picker, type Snapshot, TableList, Tabs, Title } from "./blocks";
import { Review, Tests } from "./checks";
import { Status, Task } from "./common";
import { PolicyChanges } from "./policy-changes";

export function bind(book: Book, item: Binding): Book {
  return {
    ...book,
    apps: [...book.apps.filter((x) => x.clientId !== item.clientId), item],
  };
}
const fresh = (): Rule => ({
  id: crypto.randomUUID(),
  name: "",
  effect: "allow",
  include: [],
  require: [],
  exclude: [],
});
function copy(book: Book, b: Binding, row: Rule, original: string, shared: boolean) {
  const refs = book.apps.filter((a) => a.order.includes(original));
  const fork = !shared && refs.length > 1;
  const id = fork ? crypto.randomUUID() : row.id;
  const order = b.order.includes(original)
    ? b.order.map((k) => (k === original ? id : k))
    : [...b.order, id];
  return bind(
    {
      ...book,
      rules: [...book.rules.filter((x) => x.id !== id), { ...row, id }],
    },
    { ...b, registeredGroup: false, order },
  );
}
const headings = {
  include: "满足任意一项",
  require: "必须全部满足",
  exclude: "命中时跳过本条",
};
function Editor({
  data,
  rule,
  app,
  b,
  save,
  cancel,
}: {
  data: Snapshot;
  rule: Rule;
  app: Application;
  b: Binding;
  save: (book: Book) => void;
  cancel: () => void;
}) {
  const [row, set] = useState(rule);
  const refs = data.apps.filter((x) => effective(data.book, x).order.includes(row.id));
  const [shared, sync] = useState(false);
  const [field, show] = useState<keyof typeof headings>();
  const items = options(data);
  return (
    <>
      <Title title={shared ? "编辑共享策略" : "应用专用策略"} sub={app.name + "　/　草稿"}>
        <Button variant="outline" onClick={cancel}>
          返回
        </Button>
      </Title>
      {refs.length > 1 && (
        <Panel title="要修改哪些应用？">
          <label>
            <input type="radio" checked={!shared} onChange={() => sync(false)} />
            只为「{app.name}」创建并修改副本
          </label>
          <label>
            <input type="radio" checked={shared} onChange={() => sync(true)} />
            修改共享策略，影响 {refs.length} 个应用 · {refs.map((x) => x.name).join("、")}
          </label>
        </Panel>
      )}
      <div className="sa-split">
        <Panel title="匹配条件">
          <label>
            策略名称
            <input
              value={row.name}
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
                <strong>{headings[k]}</strong>
                <p>
                  {row[k].map((i) => items.find((x) => x.id === i)?.name ?? i).join("、") ||
                    "未选择"}
                </p>
              </div>
              <button type="button" onClick={() => show(k)}>
                选择条件
              </button>
            </div>
          ))}
        </Panel>
        <Panel title="规则说明">
          <p>
            {b.privateNetwork ? "仅限私网" : "不限网络"} ·{" "}
            {b.mfa ? "本次登录需要双重验证" : "按账户设置验证"}
          </p>
          <p>
            通过登录条件检查后，若此策略最先匹配，则
            {row.effect === "allow" ? "允许" : "阻止"}
            访问，不再检查后续策略。
          </p>
          <Notice message="命中排除条件只会跳过这条策略。要拒绝访问，请将阻止策略排在允许策略之前。" />
          <Button
            disabled={!row.name.trim() || !row.include.length}
            onClick={() => save(copy(data.book, b, row, rule.id, shared))}
          >
            预览影响
          </Button>
        </Panel>
      </div>
      <Task
        title="选择条件"
        description={field ? headings[field] : ""}
        open={!!field}
        close={() => show(undefined)}
      >
        {field && (
          <Picker items={items} value={row[field]} change={(v) => set({ ...row, [field]: v })} />
        )}
        <Button onClick={() => show(undefined)}>完成</Button>
      </Task>
    </>
  );
}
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
          const restricted = item.privateNetwork || item.mfa || item.order.length > 0 || !!a.group;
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
function RuleSets({ data, update }: { data: Snapshot; update: (b: Book) => void }) {
  const [row, set] = useState<Book["sets"][number]>();
  const book = data.book;
  const refs = (id: string) =>
    book.rules.filter((r) => [...r.include, ...r.exclude, ...r.require].includes("set:" + id));
  const pool = options(data).filter((x) => !x.id.startsWith("set:"));
  return (
    <>
      <Title title="条件组" sub="满足组内任一条件，即匹配该条件组。">
        <Button onClick={() => set({ id: crypto.randomUUID(), members: [], name: "" })}>
          新建条件组
        </Button>
      </Title>
      <Panel title="条件组目录">
        <TableList
          heads={["名称", "条件", "引用策略", "操作"]}
          rows={book.sets.map((s) => ({
            id: s.id,
            cells: [
              s.name,
              s.members.map((x) => pool.find((v) => v.id === x)?.name).join("、"),
              refs(s.id)
                .map((r) => r.name)
                .join("、") || "无",
              <button key="edit" type="button" onClick={() => set(s)}>
                编辑
              </button>,
            ],
          }))}
        />
      </Panel>
      {row && (
        <Panel title="编辑条件">
          <label>
            条件组名称
            <input
              value={row.name}
              maxLength={90}
              onChange={(e) => set({ ...row, name: e.target.value })}
            />
          </label>
          <Picker items={pool} value={row.members} change={(members) => set({ ...row, members })} />
          <div className="sa-buttons">
            <Button variant="outline" onClick={() => set(undefined)}>
              取消
            </Button>
            <Button
              disabled={!row.name.trim() || !row.members.length}
              onClick={() => {
                update({
                  ...book,
                  sets: [...book.sets.filter((s) => s.id !== row.id), row],
                });
                set(undefined);
              }}
            >
              保存到草稿
            </Button>
            <Button
              variant="outline"
              disabled={!!refs(row.id).length}
              onClick={() => {
                update({
                  ...book,
                  sets: book.sets.filter((s) => s.id !== row.id),
                });
                set(undefined);
              }}
            >
              删除
            </Button>
          </div>
        </Panel>
      )}
    </>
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
        <a href={"/admin/clients/" + app.id + "?tab=members"}>查看用户与会话</a>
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
  const [restored, restore] = useState<number>();
  const [drag, dragging] = useState<number>();
  const [menu, setMenu] = useState<number>();
  const [announcement, announce] = useState("");
  const [book, update] = useState(data.book);
  const [view, open] = useState(initial);
  const query = useSearchParams();
  const found =
    page === "policies" ? data.book.rules.find((r) => r.id === query.get("rule")) : undefined;
  const [row, edit] = useState<Rule | undefined>(found);
  const [review, preview] = useState(false);
  const [test, testing] = useState(false);
  const [selected, select] = useState(
    app?.id ??
      (found && data.apps.find((a) => effective(data.book, a).order.includes(found.id))?.id) ??
      data.apps[0]?.id ??
      "",
  );
  const [mode, simple] = useState("");
  const [people, pick] = useState<string[]>([]);
  const [conflict, setConflict] = useState(false);
  const [version, base] = useState(data.version);
  const current = data.apps.find((x) => x.id === selected);
  const dirty = JSON.stringify(book) !== JSON.stringify(data.book);
  const snapshot = { ...data, book };
  const b = current && effective(book, current);
  const change = (v: Binding) => update(bind(book, v));
  const valid =
    bookSchema.safeParse(book).success &&
    book.apps.every(
      (a) => a.minutes <= (data.apps.find((x) => x.id === a.clientId)?.managed ? 30 : 10080),
    );
  if (version < data.version && dirty)
    return (
      <Panel title="策略已有新版本">
        <p>
          草稿基于 v{version}，当前已发布 v{data.version}。加载新版会丢弃本地更改。
        </p>
        <Button variant="outline" onClick={() => setConflict(!conflict)}>
          查看差异
        </Button>
        {conflict && (
          <TableList
            heads={["应用", "已发布", "本地草稿"]}
            rows={data.apps
              .filter(
                (a) =>
                  JSON.stringify(effective(data.book, a)) !== JSON.stringify(effective(book, a)) ||
                  data.book.rules.some(
                    (r) =>
                      effective(data.book, a).order.includes(r.id) &&
                      JSON.stringify(r) !== JSON.stringify(book.rules.find((x) => x.id === r.id)),
                  ),
              )
              .map((a) => ({
                id: a.id,
                cells: [
                  a.name,
                  ...[data.book, book].map((v) =>
                    JSON.stringify([
                      effective(v, a),
                      v.rules.filter((r) => effective(v, a).order.includes(r.id)),
                    ]),
                  ),
                ],
              }))}
          />
        )}
        <Button
          onClick={() => {
            update(data.book);
            base(data.version);
            preview(false);
          }}
        >
          放弃草稿并加载新版
        </Button>
      </Panel>
    );
  if (review)
    return (
      <Review
        data={data}
        book={book}
        back={() => preview(false)}
        done={() => {
          base(data.version + 1);
          preview(false);
          finish?.();
        }}
      />
    );
  if (test)
    return (
      <>
        <Button variant="outline" onClick={() => testing(false)}>
          返回编辑
        </Button>
        <Tests data={data} book={book} initialApp={current?.id} />
      </>
    );
  if (row && current && b)
    return (
      <Editor
        rule={row}
        app={current}
        b={b}
        data={snapshot}
        cancel={() => edit(undefined)}
        save={(v) => {
          update(v);
          edit(undefined);
          preview(true);
        }}
      />
    );
  const changes = dirty && (
    <div className="sa-actions">
      <span>草稿 v{version + 1}</span>
      {!valid && <small>请检查名称、匹配条件和会话上限。</small>}
      <Button variant="outline" onClick={() => update(data.book)}>
        放弃更改
      </Button>
      <Button variant="outline" disabled={!valid} onClick={() => testing(true)}>
        测试访问
      </Button>
      <Button disabled={!valid} onClick={() => preview(true)}>
        检查影响
      </Button>
    </div>
  );
  if (page === "sets")
    return (
      <>
        <RuleSets data={snapshot} update={update} />
        {changes}
      </>
    );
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
    const defaults = data.apps.filter((a) => effective(book, a).fallback);
    const refs = (id: string) => data.apps.filter((x) => effective(book, x).order.includes(id));
    const pool = options(snapshot);
    return (
      <>
        <Title title="访问策略">
          <Button disabled={!current} onClick={() => open("advanced")}>
            创建策略
          </Button>
        </Title>
        <Panel
          title="新账户如何获得访问权限"
          action={
            <button type="button" onClick={() => open("default")}>
              管理默认策略
            </button>
          }
        >
          <div className="sa-graph">
            <span>
              注册成功<small>所有注册方式</small>
            </span>
            <span>
              默认访问<small>未匹配策略时适用</small>
            </span>
            <span>
              {defaults.length === 1 ? defaults[0]?.name : `${defaults.length} 个应用`}
              <small>已启用默认访问</small>
            </span>
            <span>
              检查访问条件<small>通过后进入</small>
            </span>
          </div>
        </Panel>
        <section className="sa-catalog">
          <h2>策略目录</h2>
          <TableList
            heads={["策略", "范围", "匹配条件", "引用", "结果"]}
            rows={[
              {
                id: "base",
                cells: [
                  <button type="button" key="default" onClick={() => open("default")}>
                    默认访问
                  </button>,
                  "系统默认",
                  "账户已启用且未匹配其他策略",
                  data.apps.filter((a) => effective(book, a).fallback).length + " 个应用",
                  <Status key="allow" tone="success">
                    允许
                  </Status>,
                ],
              },
              ...book.rules.map((r) => ({
                id: r.id,
                cells: [
                  <button
                    key="edit"
                    type="button"
                    onClick={() => {
                      select(refs(r.id)[0]?.id ?? selected);
                      edit(r);
                    }}
                  >
                    {r.name}
                  </button>,
                  refs(r.id).length > 1 ? "共享" : "应用专用",
                  r.include.map((c) => pool.find((v) => v.id === c)?.name).join("、"),
                  refs(r.id)
                    .map((x) => x.name)
                    .join("、") || "未引用",
                  <Status key="result" tone={r.effect === "allow" ? "success" : "destructive"}>
                    {verdictLabel(r)}
                  </Status>,
                ],
              })),
            ]}
          />
        </section>
        <Notice message="应用按顺序检查策略，匹配后停止。未匹配时检查默认访问。" />
        {restored !== undefined && (
          <Task
            open
            title={"已创建 v" + (version + 1) + " 草稿"}
            description={`已将 v${restored} 恢复为草稿。发布前仍使用 v${data.version}。`}
            close={() => restore(undefined)}
            wide
          >
            <PolicyChanges data={data} book={book} apps={data.apps} />
            {!valid && <Notice danger message="请检查应用和策略配置后再继续。" />}
            <Button
              disabled={!valid}
              onClick={() => {
                restore(undefined);
                preview(true);
              }}
            >
              查看访问影响
            </Button>
            <Button variant="outline" onClick={() => restore(undefined)}>
              返回版本历史
            </Button>
          </Task>
        )}
        <details className="sa-history">
          <summary>已发布版本 · v{data.version}</summary>
          {data.history.map((h) => (
            <div className="sa-line" key={h.version}>
              v{h.version}　{new Date(h.at).toLocaleString("zh-CN")}
              <button
                type="button"
                disabled={dirty || h.version === data.version}
                onClick={() => {
                  restore(h.version);
                  update({
                    ...h.book,
                    apps: [
                      ...h.book.apps,
                      ...data.book.apps.filter(
                        (a) => !h.book.apps.some((x) => x.clientId === a.clientId),
                      ),
                    ],
                  });
                }}
              >
                恢复为草稿
              </button>
            </div>
          ))}
        </details>
        {changes}
      </>
    );
  }
  if (!current || !b) return <Notice message="请先选择应用。" />;
  const rules = b.order.flatMap((id) => book.rules.filter((r) => r.id === id));
  const complex =
    rules.length > 1 ||
    rules.some(
      (r) =>
        r.effect === "deny" ||
        r.require.length ||
        r.exclude.length ||
        r.include.some((k) => k.startsWith("set:")) ||
        book.apps.filter((a) => a.order.includes(r.id)).length > 1,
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
    ? people
    : b.registeredGroup
      ? ["group:" + current.group]
      : (original?.include ?? []);
  const isMixed = original && new Set(original.include.map((c) => c.split(":")[0])).size > 1;
  const move = (i: number, step: number) => {
    if (!rules[i] || i + step < 0 || i + step >= b.order.length || !step) return;
    announce(`${rules[i].name} 已移到第 ${i + step + 1} 位`);
    const order = [...b.order];
    const [key] = order.splice(i, 1);
    if (key) {
      order.splice(i + step, 0, key);
      change({ ...b, order });
    }
  };
  const applySimple = () => {
    const rules = book.rules.filter((r) => r.id !== original?.id);
    const item = {
      ...b,
      registeredGroup: false,
      fallback: scope === "所有已注册用户",
      order: [] as string[],
    };
    if (scope.startsWith("指定")) {
      const rule = {
        ...fresh(),
        id: original?.id ?? crypto.randomUUID(),
        name: (current.name + " · " + scope).slice(0, 90),
        include: chosen,
      };
      rules.push(rule);
      item.order = [rule.id];
    }
    update(bind({ ...book, rules }, item));
    simple("");
    pick([]);
  };
  return (
    <>
      {!app && (
        <Title title="应用策略">
          <select
            aria-label="应用"
            value={selected}
            onChange={(e) => {
              select(e.target.value);
              simple("");
              pick([]);
            }}
          >
            {data.apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </Title>
      )}
      {view === "security" ? (
        <Security app={current} b={b} change={change} />
      ) : (
        <>
          <Tabs
            value={view === "simple" ? "简单配置" : "高级策略"}
            items={["简单配置", "高级策略"]}
            onChange={(v) => open(v === "简单配置" ? "simple" : "advanced")}
          />
          <div className="sa-split">
            <Panel
              title={view === "simple" ? "谁能访问" : "策略顺序"}
              action={view !== "simple" && <Button onClick={() => edit(fresh())}>添加策略</Button>}
            >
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
                          onChange={() => {
                            simple(label);
                            pick([]);
                          }}
                        />
                        {label}
                      </label>
                    ))}
                    {scope.startsWith("指定") && (
                      <Picker
                        items={options(snapshot).filter((x) =>
                          x.id.startsWith(scope === "指定用户" ? "user:" : "group:"),
                        )}
                        value={chosen}
                        change={(ids) => {
                          simple(scope);
                          pick(ids);
                        }}
                      />
                    )}
                    <Button
                      disabled={!mode || (scope.startsWith("指定") && !chosen.length)}
                      onClick={applySimple}
                    >
                      保存到草稿
                    </Button>
                  </>
                )
              ) : (
                <>
                  <p>
                    第一条匹配的策略决定访问结果。
                    {b.fallback ? "均未匹配时，默认允许访问。" : "默认访问已关闭。"}
                  </p>
                  {b.registeredGroup && <p>此应用按登记的管理权限组判断访问资格。</p>}
                  <span className="sr-only" aria-live="polite">
                    {announcement}
                  </span>
                  {rules.map((r, i) => (
                    <fieldset
                      key={r.id}
                      className="sa-rule"
                      aria-label={r.name}
                      data-drag={drag === i}
                      onDragOver={(e) => {
                        if (drag !== undefined) e.preventDefault();
                      }}
                      onDrop={(e) => {
                        e.preventDefault();
                        if (drag !== undefined) move(drag, i - drag);
                        dragging(undefined);
                      }}
                    >
                      <button
                        type="button"
                        className="sa-grip"
                        aria-label={`调整 ${r.name} 顺序`}
                        title="拖动或按上下方向键调整顺序"
                        draggable
                        onDragStart={(e) => {
                          e.dataTransfer.setData("text/plain", r.id);
                          dragging(i);
                        }}
                        onDragEnd={() => dragging(undefined)}
                        onKeyDown={(e) => {
                          if (e.key === "ArrowUp" || e.key === "ArrowDown") {
                            e.preventDefault();
                            move(i, e.key === "ArrowUp" ? -1 : 1);
                          }
                        }}
                        onClick={() => setMenu(i)}
                      >
                        <GripVertical size={18} />
                      </button>
                      <strong data-state={r.effect === "allow" ? "ok" : "bad"}>
                        {verdictLabel(r)}
                      </strong>
                      <button type="button" className="sa-rule-name" onClick={() => edit(r)}>
                        {r.name}
                        <small>
                          {r.include
                            .map(
                              (key) =>
                                options(snapshot).find((item) => item.id === key)?.name ?? key,
                            )
                            .join("、")}
                        </small>
                      </button>
                      <button
                        type="button"
                        aria-label={`更多操作 · ${r.name}`}
                        onClick={() => setMenu(i)}
                      >
                        <Ellipsis size={18} />
                      </button>
                    </fieldset>
                  ))}
                  {menu !== undefined && rules[menu] && (
                    <Task open close={() => setMenu(undefined)} title={rules[menu].name}>
                      <Button
                        variant="outline"
                        disabled={!menu}
                        onClick={() => {
                          move(menu, -1);
                          setMenu(undefined);
                        }}
                      >
                        上移
                      </Button>
                      <Button
                        variant="outline"
                        disabled={menu === rules.length - 1}
                        onClick={() => {
                          move(menu, 1);
                          setMenu(undefined);
                        }}
                      >
                        下移
                      </Button>
                      <Button
                        variant="outline"
                        onClick={() => {
                          change({
                            ...b,
                            order: b.order.filter((_, i) => i !== menu),
                          });
                          setMenu(undefined);
                        }}
                      >
                        从此应用移除
                      </Button>
                    </Task>
                  )}
                  <select
                    aria-label="引用已有策略"
                    value=""
                    onChange={(e) =>
                      change({
                        ...b,
                        registeredGroup: false,
                        order: [...b.order, e.target.value],
                      })
                    }
                  >
                    <option value="" disabled>
                      引用已有策略
                    </option>
                    {book.rules
                      .filter((r) => !b.order.includes(r.id))
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.name}
                        </option>
                      ))}
                  </select>
                  <label>
                    <input
                      type="checkbox"
                      disabled={current.managed}
                      checked={b.fallback}
                      onChange={(e) => change({ ...b, fallback: e.target.checked })}
                    />
                    未匹配任何策略时，允许已启用的账户访问
                  </label>
                  {warnings(book, current, data.people).map((msg) => (
                    <Notice key={msg} danger message={msg} />
                  ))}
                  {rules.some((r) => r.effect === "deny") && (
                    <Button
                      variant="outline"
                      onClick={() =>
                        change({
                          ...b,
                          order: [...rules]
                            .sort(
                              (a, z) => Number(a.effect === "allow") - Number(z.effect === "allow"),
                            )
                            .map((r) => r.id),
                        })
                      }
                    >
                      将全部阻止策略移到最前
                    </Button>
                  )}
                </>
              )}
            </Panel>
            <Panel title="当前范围">
              {current.group && (
                <p>
                  必须属于 {data.groups.find((g) => g.key === current.group)?.name ?? current.group}
                </p>
              )}
              {rules.map((r) => (
                <button key={r.id} type="button" onClick={() => edit(r)}>
                  {r.name} · {verdictLabel(r)} ·{" "}
                  {book.apps.filter((x) => x.order.includes(r.id)).length} 个应用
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
                {b.privateNetwork ? "仅限私网" : "不限网络"} ·{" "}
                {b.mfa ? "本次双重验证" : "按账户设置验证"}
              </p>
              <Button variant="outline" onClick={() => testing(true)}>
                测试访问
              </Button>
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
    <>
      <Panel title="判断顺序">
        <p>01　检查账户、应用和登录条件</p>
        <p>02　按顺序检查专用和共享策略，以首条匹配结果为准</p>
        <p>03　均未匹配时，检查默认访问</p>
        <Notice message="普通应用未匹配任何策略时，只有开启默认访问才允许进入。" />
      </Panel>
    </>
  );
}
