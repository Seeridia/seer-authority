import { type Application, type Book, effective, policyMinutes } from "@/lib/policy";
import { duration, options, Panel, type Snapshot, TableList } from "./blocks";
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
  function compare(kind: string, key: string, prev?: string, next?: string) {
    if (prev !== next)
      rows.push({ id: String(rows.length), cells: [kind, key, prev || "无", next || "无"] });
  }
  for (const a of apps) {
    const base = effective(data.book, a),
      draft = effective(book, a);
    const fields = (b: typeof base, src: Book) => ({
      网络: a.private || b.privateNetwork ? "仅限私网" : "不限",
      双重验证: a.managed || b.mfa ? "每次登录" : "按账户设置",
      会话上限: duration(policyMinutes(a, b)),
      默认访问: b.fallback ? "允许" : "阻止",
      指定权限组: b.registeredGroup ? (a.group ?? "未设置") : "未启用",
      嵌入来源: b.origins.join("、"),
      策略顺序: b.order.map((id) => src.rules.find((r) => r.id === id)?.name ?? id).join(" → "),
    });
    const before = fields(base, data.book),
      after = fields(draft, book);
    for (const key of Object.keys(before) as (keyof typeof before)[])
      compare(a.name, key, before[key], after[key]);
  }
  function conditions(src: Book) {
    const pool = new Map(options({ ...data, book: src }).map((x) => [x.id, x.name]));
    const values = (ids: string[]) => ids.map((id) => pool.get(id) ?? id).join("、");
    const result = new Map<string, Record<string, string>>();
    for (const rule of src.rules)
      result.set("rule:" + rule.id, {
        名称: rule.name,
        结果: rule.effect === "allow" ? "允许" : "阻止",
        满足任意一项: values(rule.include),
        必须全部满足: values(rule.require),
        排除: values(rule.exclude),
      });
    for (const group of src.sets)
      result.set("set:" + group.id, { 名称: group.name, 成员: values(group.members) });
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
