"use client";

import { ArrowDown, ArrowUp, Ellipsis, GripVertical, Pencil, Undo2 } from "lucide-react";
import { useMemo, useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice } from "@/components/workspace";
import { type Application, type Binding, effective, type Rule, warnings } from "@/lib/policy";
import { type Snapshot, verdict } from "./blocks";
import { Status, Task } from "./common";
import { bind } from "./policy-draft";
import { impact } from "./policy-impact";
import styles from "./policy-order.module.css";

function OrderImpact({
  data,
  app,
  before,
  restore,
}: {
  data: Snapshot;
  app: Application;
  before: string[];
  restore: () => void;
}) {
  // Compare only the order, including rules already edited in this draft.
  // The publication review separately checks active sessions and saved tests.
  const changes = useMemo(() => {
    const binding = effective(data.book, app);
    const book = bind(data.book, { ...binding, order: before });
    return impact({ ...data, book, sessions: [] }, data.book, [app]);
  }, [data, app, before]);
  return (
    <div className={styles.impact} data-changed={!!changes.length}>
      <div role="status" aria-atomic="true">
        {!app.enabled || app.unavailable ? (
          <p>应用当前不可用。启用后请重新检查访问结果。</p>
        ) : changes.length ? (
          <>
            <strong>顺序调整会改变 {changes.length} 个账户的访问权限</strong>
            {changes.slice(0, 3).map(({ person, current, future }) => (
              <p key={person.id}>
                <bdi>{person.name}</bdi> · {verdict[current.verdict]} → {verdict[future.verdict]}（
                {future.reason}）
              </p>
            ))}
            <small>按当前成员满足网络和验证要求时估算。发布前请检查完整影响。</small>
          </>
        ) : (
          <p>按当前成员和验证条件估算，调整顺序未改变访问结果。</p>
        )}
      </div>
      <Button variant="outline" size="sm" onClick={restore}>
        <Undo2 aria-hidden />
        还原顺序
      </Button>
    </div>
  );
}

export function PolicyOrder({
  data,
  app,
  rules,
  before,
  change,
  edit,
  describe,
  ruleName,
}: {
  data: Snapshot;
  app: Application;
  rules: Rule[];
  before?: string[];
  change: (binding: Binding) => void;
  edit: (rule: Rule, trigger: string) => void;
  describe: (conditions: string[]) => string;
  ruleName: (rule: Rule) => string;
}) {
  const binding = effective(data.book, app);
  const { order } = binding;
  const [drag, dragging] = useState<number>();
  const [menu, setMenu] = useState<number>();
  const [announcement, announce] = useState("");
  const selected = menu === undefined ? undefined : rules[menu];
  const close = () => setMenu(undefined);
  const reorder = (order: string[], message: string) => {
    announce(message);
    change({ ...binding, order });
    close();
  };
  function move(from: number, to: number) {
    const rule = rules[from];
    if (!rule || from === to || to < 0 || to >= order.length) return;
    const next = [...order];
    next.splice(from, 1);
    next.splice(to, 0, rule.id);
    reorder(next, `${ruleName(rule)} 已移到第 ${to + 1} 位`);
  }
  const unused = data.book.rules.filter((r) => !order.includes(r.id));
  const firstAllow = rules.findIndex((r) => r.effect === "allow");
  const canPrioritize =
    firstAllow >= 0 && rules.slice(firstAllow + 1).some((r) => r.effect === "deny");

  return (
    <>
      <p>
        第一条匹配的策略决定访问结果。
        {binding.fallback
          ? "均未匹配时，默认允许访问。"
          : binding.registeredGroup
            ? "未添加策略时按登记的管理权限组判断。"
            : "未匹配时拒绝访问。"}
      </p>
      <span className="sr-only" aria-live="polite">
        {announcement}
      </span>
      {rules.length > 0 && (
        <ol className={styles.order} aria-label="策略执行顺序">
          {rules.map((r, i) => (
            <li
              key={r.id}
              className={styles.rule}
              data-drag={drag === i}
              onDragOver={(event) => {
                if (drag !== undefined) event.preventDefault();
              }}
              onDrop={(event) => {
                event.preventDefault();
                if (drag !== undefined) move(drag, i);
                dragging(undefined);
              }}
            >
              <button
                type="button"
                className={styles.grip}
                aria-label={`调整 ${ruleName(r)} 顺序`}
                title="拖动或按上下方向键调整顺序"
                draggable
                onDragStart={(event) => {
                  event.dataTransfer.setData("text/plain", "");
                  event.dataTransfer.effectAllowed = "move";
                  dragging(i);
                }}
                onDragEnd={() => dragging(undefined)}
                onKeyDown={(event) => {
                  if (event.key === "ArrowUp" || event.key === "ArrowDown") {
                    event.preventDefault();
                    move(i, i + (event.key === "ArrowUp" ? -1 : 1));
                  }
                }}
                onClick={() => setMenu(i)}
              >
                <span aria-hidden>{String(i + 1).padStart(2, "0")}</span>
                <GripVertical aria-hidden size={15} />
              </button>
              <span className={styles.index} aria-hidden>
                {String(i + 1).padStart(2, "0")}
              </span>
              <Status tone={r.effect === "allow" ? "success" : "destructive"}>
                {verdict[r.effect]}
              </Status>
              <button
                type="button"
                className={styles.name}
                id={`policy-order-${r.id}`}
                onClick={() => edit(r, `policy-order-${r.id}`)}
              >
                <strong>{ruleName(r)}</strong>
                <small>{describe(r.include)}</small>
                {r.require.length > 0 && <small>还需满足 · {describe(r.require)}</small>}
                {r.exclude.length > 0 && <small>跳过 · {describe(r.exclude)}</small>}
              </button>
              <div className={styles.moves}>
                <button
                  type="button"
                  disabled={!i}
                  aria-label={`上移 ${ruleName(r)}`}
                  onClick={() => move(i, i - 1)}
                >
                  <ArrowUp aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={i === rules.length - 1}
                  aria-label={`下移 ${ruleName(r)}`}
                  onClick={() => move(i, i + 1)}
                >
                  <ArrowDown aria-hidden />
                </button>
                <button
                  type="button"
                  id={`policy-actions-${r.id}`}
                  aria-label={`更多操作 · ${ruleName(r)}`}
                  aria-haspopup="dialog"
                  onClick={() => setMenu(i)}
                >
                  <Ellipsis aria-hidden />
                </button>
              </div>
            </li>
          ))}
        </ol>
      )}
      {selected && menu !== undefined && (
        <Task open close={close} className={styles.menu} title={ruleName(selected)}>
          <div className={styles.actions}>
            {menu > 0 && (
              <Button variant="secondary" onClick={() => move(menu, menu - 1)}>
                <ArrowUp aria-hidden />
                上移一位
              </Button>
            )}
            {menu < rules.length - 1 && (
              <Button variant="secondary" onClick={() => move(menu, menu + 1)}>
                <ArrowDown aria-hidden />
                下移一位
              </Button>
            )}
            <Button variant="ghost" onClick={() => edit(selected, `policy-actions-${selected.id}`)}>
              <Pencil aria-hidden />
              编辑策略
            </Button>
            <Button
              variant="ghost"
              className="text-destructive"
              onClick={() =>
                reorder(
                  order.filter((id) => id !== selected.id),
                  `已从此应用移除 ${ruleName(selected)}`,
                )
              }
            >
              从此应用移除
            </Button>
          </div>
          <Button variant="outline" onClick={close}>
            取消
          </Button>
        </Task>
      )}
      {before && (
        <OrderImpact
          data={data}
          app={app}
          before={before}
          restore={() => reorder(before, "已还原调整前的策略顺序")}
        />
      )}
      {warnings(data.book, app, data.people).map((msg) => (
        <Notice key={msg} danger message={msg} />
      ))}
      {canPrioritize && (
        <Button
          variant="outline"
          onClick={() =>
            reorder(
              [...rules]
                .sort((a, z) => Number(a.effect === "allow") - Number(z.effect === "allow"))
                .map((r) => r.id),
              "已将全部阻止策略移到最前",
            )
          }
        >
          将全部阻止策略移到最前
        </Button>
      )}
      {unused.length > 0 && (
        <select
          aria-label="引用已有策略"
          value=""
          onChange={(e) =>
            change({ ...binding, registeredGroup: false, order: [...order, e.target.value] })
          }
        >
          <option value="" disabled>
            引用已有策略
          </option>
          {unused.map((r) => (
            <option key={r.id} value={r.id}>
              {ruleName(r)}
            </option>
          ))}
        </select>
      )}
      <label>
        <input
          type="checkbox"
          disabled={app.managed}
          checked={binding.fallback}
          onChange={(e) => change({ ...binding, fallback: e.target.checked })}
        />
        未匹配任何策略时，允许已启用的账户访问
      </label>
    </>
  );
}
