"use client";

import type { Book, Decision } from "@/lib/policy";
import { Panel, type Snapshot, TableList, verdict } from "./blocks";
import styles from "./checks.module.css";
import { Status } from "./common";
import { distinctLabel } from "./model";
import { regressionResults } from "./policy-impact";
import { networkNames, proofNames } from "./policy-simulation";
import { useAdmin } from "./proof";

export const tones = {
  allow: "success",
  deny: "destructive",
  verify: "warning",
  unknown: "muted",
} as const;
export const newTab = { target: "_blank", rel: "noopener noreferrer" };

export function DecisionTrace({ decision }: { decision: Decision }) {
  return (
    <ol className={styles.trace}>
      {decision.trace.map(({ name, result }, i) => (
        <li key={`${name}-${String(i)}`}>
          <span>
            {i + 1}　{name}
          </span>
          <Status
            tone={result === "允许" ? "success" : result === "阻止" ? "destructive" : "muted"}
          >
            {result === "允许" || result === "阻止" ? "命中 · " : ""}
            {result}
          </Status>
        </li>
      ))}
    </ol>
  );
}

export function Regression({
  data,
  book,
  manage = false,
  keepPage = !manage,
  summary,
}: {
  data: Snapshot;
  book: Book;
  manage?: boolean;
  keepPage?: boolean;
  summary?: ReturnType<typeof regressionResults>;
}) {
  const { confirm } = useAdmin();
  const { results, passed, failed, unknown, blocked } = summary ?? regressionResults(data, book);
  const apps = new Map(data.apps.map((app) => [app.id, distinctLabel(app, data.apps)]));
  const people = new Map(data.people.map((person) => [person.id, person.name]));
  return (
    <div id="regression" tabIndex={-1} className={styles.regression}>
      <Panel
        title={manage ? "已保存的测试" : "回归测试"}
        action={
          <small>
            {passed} 通过 · {failed} 失败 · {unknown} 条件未知
          </small>
        }
      >
        {results.length > 0 && (
          <p role="status">
            {blocked
              ? "有用例失败或条件未知，无法发布。请核对策略、测试条件和预期结果。"
              : "所有用例均已通过。"}
            {keepPage && "查看用例会在新标签页打开已发布的策略，保留本页内容。"}
          </p>
        )}
        <TableList
          heads={["测试用例", "应用", "测试条件", "预期", "当前结果", "原因", "操作"]}
          empty="暂无测试用例。保存模拟条件和预期结果后，每次发布策略前都会自动检查。"
          rows={results.map((t) => ({
            id: t.id,
            cells: [
              t.name,
              apps.get(t.clientId) ?? "应用不存在",
              <div key="conditions">
                {people.get(t.userId) ?? "账户不存在"}
                <small>
                  {t.network === "unknown" ? "网络未知" : networkNames[t.network]} · 本次验证
                  {proofNames[t.proof]}
                </small>
              </div>,
              verdict[t.expected],
              <Status
                key="result"
                tone={t.verdict === "unknown" ? "warning" : t.passed ? "success" : "destructive"}
              >
                {t.verdict !== "unknown" && (t.passed ? "通过 · " : "失败 · ")}
                {verdict[t.verdict]}
              </Status>,
              t.reason,
              <div key="actions" className="sa-buttons">
                <a
                  href={`/admin/tests?case=${encodeURIComponent(t.id)}`}
                  {...(keepPage ? newTab : {})}
                  aria-label={`查看用例「${t.name}」${keepPage ? "（新标签页）" : ""}`}
                >
                  查看
                </a>
                {manage && (
                  <button
                    type="button"
                    onClick={() =>
                      confirm({
                        path: "policies/tests",
                        version: data.testVersion,
                        title: "删除测试用例？",
                        method: "PUT",
                        summary: `删除「${t.name}」后，发布策略时将不再检查此用例。`,
                        accept: "删除用例",
                        body: { tests: data.tests.filter((x) => x.id !== t.id) },
                        danger: true,
                        success: "已删除测试用例。",
                      })
                    }
                  >
                    删除
                  </button>
                )}
              </div>,
            ],
          }))}
        />
      </Panel>
    </div>
  );
}
