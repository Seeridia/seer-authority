"use client";
import { useSearchParams } from "next/navigation";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Notice, useResource, when } from "@/components/workspace";
import {
  type Application,
  type Book,
  confirmed,
  decide,
  dependencies,
  effective,
  policyMinutes,
  regress,
  type TestCase,
  testSchema,
  warnings,
} from "@/lib/policy";
import { Metrics, Panel, type Snapshot, TableList, Title, verdict } from "./blocks";
import { decisions, type Event, type Page, reasons } from "./model";
import { PolicyChanges } from "./policy-changes";
import { useAdmin } from "./proof";

export function Regression({
  data,
  book,
  manage = false,
}: {
  data: Snapshot;
  book: Book;
  manage?: boolean;
}) {
  const { confirm } = useAdmin();
  const results = regress(book, data.apps, data.people, data.tests);
  const failures = results.filter((r) => !r.passed && r.verdict !== "unknown");
  return (
    <Panel
      title="回归测试"
      action={
        <small>
          {results.filter((x) => x.passed).length} 通过 · {failures.length} 失败 ·{" "}
          {results.filter((r) => r.verdict === "unknown").length} 条件未知
        </small>
      }
    >
      <TableList
        heads={["测试用例", "预期", "当前结果", "原因", "操作"]}
        empty="暂无测试用例。保存模拟条件和预期结果后，每次发布策略前都会自动检查。"
        rows={results.map((t) => ({
          id: t.id,
          cells: [
            t.name,
            verdict[t.expected],
            <strong key="result" data-state={t.passed ? "ok" : "bad"}>
              {verdict[t.verdict]}
            </strong>,
            t.reason,
            <div key="actions" className="sa-buttons">
              <a href={"/admin/tests?case=" + t.id}>查看</a>
              {manage && (
                <button
                  type="button"
                  onClick={() =>
                    confirm({
                      path: "policies/tests",
                      version: data.testVersion,
                      title: "删除测试用例？",
                      method: "PUT",
                      summary: "删除「" + t.name + "」后，发布策略时将不再检查此用例。",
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
  );
}
export function Tests({
  data,
  book = data.book,
  initialApp,
}: {
  data: Snapshot;
  book?: Book;
  initialApp?: string;
}) {
  const params = useSearchParams();
  const { confirm } = useAdmin();
  const saved = data.tests.find((t) => t.id === params.get("case"));
  const [userId, user] = useState(saved?.userId ?? params.get("user") ?? data.people[0]?.id ?? "");
  const [clientId, client] = useState(
    initialApp ?? saved?.clientId ?? params.get("app") ?? data.apps[0]?.id ?? "",
  );
  const [network, net] = useState<TestCase["network"]>(
    saved?.network ?? (params.has("event") ? "unknown" : "private"),
  );
  const [proof, verify] = useState<TestCase["proof"]>(
    saved?.proof ?? (params.has("event") ? "unknown" : "verified"),
  );
  const [expected, expect] = useState<TestCase["expected"]>(saved?.expected ?? "allow");
  const [name, title] = useState(saved?.name ?? "");
  const app = data.apps.find((a) => a.id === clientId);
  const person = data.people.find((u) => u.id === userId);
  const query =
    app && person
      ? new URLSearchParams({
          actor: person.id,
          target: app.id,
          action: "app.access",
          limit: "1",
        }).toString()
      : "";
  const history = useResource<Page<Event>>(query ? "admin/audit?" + query : null, data.version);
  const last = history.data?.items[0];
  const decision = app && person && decide(book, app, person, { proof, network });
  const fallback = person?.name + " · " + app?.name + " · " + verdict[expected];
  function save() {
    const row = testSchema.parse({
      userId,
      clientId,
      proof,
      network,
      expected,
      name: name.trim() || fallback,
      id: saved?.id ?? crypto.randomUUID(),
    });
    confirm({
      title: saved ? "更新测试用例？" : "保存测试用例？",
      summary: "「" + row.name + "」的结果必须符合预期，策略才能发布。",
      method: "PUT",
      version: data.testVersion,
      body: { tests: [...data.tests.filter((t) => t.id !== row.id), row] },
      path: "policies/tests",
      success: "测试用例已保存。",
    });
  }
  return (
    <>
      <Title
        title={app && person ? person.name + " 访问 " + app.name : "策略测试"}
        sub={(book === data.book ? "当前策略 v" : "草稿 · 基于 v") + data.version}
      />
      {params.has("event") && (
        <Notice message="已从访问记录填入账户和应用。请补充当时的网络及验证状态。" />
      )}
      <div className="sa-split">
        <Panel title="测试条件">
          <label>
            应用
            <select
              value={clientId}
              disabled={!!initialApp}
              onChange={(e) => client(e.target.value)}
            >
              {data.apps.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            账户
            <select value={userId} onChange={(e) => user(e.target.value)}>
              {data.people.map((x) => (
                <option key={x.id} value={x.id}>
                  {x.name} {x.username}
                </option>
              ))}
            </select>
          </label>
          <label>
            网络
            <select value={network} onChange={(e) => net(e.target.value as TestCase["network"])}>
              <option value="private">已连接私网</option>
              <option value="public">公网</option>
              <option value="unknown">未知</option>
            </select>
          </label>
          <label>
            本次双重验证
            <select value={proof} onChange={(e) => verify(e.target.value as TestCase["proof"])}>
              <option value="verified">已验证</option>
              <option value="missing">未验证</option>
              <option value="unknown">未知</option>
            </select>
          </label>
          <div className="sa-buttons">
            {(
              [
                ["私网 · 已验证", "private", "verified"],
                ["私网 · 未验证", "private", "missing"],
                ["公网 · 已验证", "public", "verified"],
              ] as const
            ).map(([label, a, b]) => (
              <Button
                key={label}
                variant="outline"
                onClick={() => {
                  net(a);
                  verify(b);
                }}
              >
                {label}
              </Button>
            ))}
          </div>
        </Panel>
        <Panel
          title="模拟结果"
          action={
            decision && (
              <strong data-state={decision.verdict === "allow" ? "ok" : "bad"}>
                {verdict[decision.verdict]}
              </strong>
            )
          }
        >
          {decision ? (
            <>
              <p>{decision.reason}</p>
              {decision.trace.map((t, i) => (
                <div className="sa-line" key={t.name + "-" + t.result + "-" + String(i)}>
                  <span>
                    {i + 1}　{t.name}
                  </span>
                  <strong>{t.result}</strong>
                </div>
              ))}
              <label>
                用例名称
                <input
                  value={name}
                  maxLength={90}
                  placeholder={fallback}
                  onChange={(e) => title(e.target.value)}
                />
              </label>
              <label>
                预期结果
                <select
                  value={expected}
                  onChange={(e) => expect(e.target.value as TestCase["expected"])}
                >
                  <option value="allow">允许</option>
                  <option value="deny">阻止</option>
                  <option value="verify">需要验证</option>
                </select>
              </label>
              <Button
                onClick={save}
                disabled={
                  decision.verdict === "unknown" ||
                  !(name.trim() || fallback).length ||
                  (name.trim() || fallback).length > 90
                }
              >
                {saved ? "更新测试用例" : "保存测试用例"}
              </Button>
            </>
          ) : (
            <p>请选择已登记的应用和要测试的账户。</p>
          )}
        </Panel>
      </div>
      {query && (
        <Panel title="上次访问" action={<a href={"/admin/audit?" + query}>查看访问记录</a>}>
          {last ? (
            <>
              <div className="sa-line">
                <span>
                  {when(last.at)}　{last.requestId}
                </span>
                <strong data-state={last.decision === "allowed" ? "ok" : "bad"}>
                  {decisions[last.decision]}
                </strong>
              </div>
              <p>{reasons[last.reason] ?? "查看访问记录了解详情"}</p>
            </>
          ) : (
            <p>
              {history.error
                ? "暂时无法获取上次访问记录，请稍后重试。"
                : history.data
                  ? "暂无此账户访问该应用的记录。"
                  : "正在查询…"}
            </p>
          )}
        </Panel>
      )}
      <Regression data={data} book={book} manage />
    </>
  );
}

export function impact(data: Snapshot, book: Book, apps: Application[]) {
  return apps.flatMap((app) => {
    const a = effective(data.book, app),
      b = effective(book, app);
    const limit = policyMinutes(app, b);
    return data.people.flatMap((person) => {
      const current = decide(data.book, app, person, confirmed);
      const future = decide(book, app, person, confirmed);
      const sessions = data.sessions.filter((s) => s.clientId === app.id && s.userId === person.id);
      const recheck = sessions.filter(
        (s) =>
          (!a.privateNetwork && b.privateNetwork) ||
          (!a.mfa && b.mfa && !s.proof) ||
          (limit < policyMinutes(app, a) &&
            Date.parse(s.at) + limit * 60000 <= Date.parse(data.at)),
      ).length;
      const stop = future.verdict !== "allow" ? sessions.length : recheck;
      return current.verdict === future.verdict && !stop
        ? []
        : [{ app, person, current, future, stop, recheck }];
    });
  });
}
export function Review({
  data,
  book,
  back,
  done,
}: {
  data: Snapshot;
  book: Book;
  back: () => void;
  done: () => void;
}) {
  const { confirm } = useAdmin();
  const apps = data.apps.filter((a) => dependencies(data.book, a) !== dependencies(book, a));
  const rows = impact(data, book, apps);
  const errors = apps.flatMap((a) => warnings(book, a, data.people).map((s) => a.name + " · " + s));
  const blocked = regress(book, data.apps, data.people, data.tests).some((t) => !t.passed);
  const label =
    "v" +
    data.version +
    " → v" +
    (data.version + 1) +
    "　·　" +
    (apps.map((a) => a.name).join("、") || "策略目录");
  const stopped = rows.reduce((s, r) => s + r.stop, 0);
  const publish = () =>
    confirm({
      method: "PUT",
      title: "发布访问策略？",
      summary: label + "。预计会中断 " + stopped + " 个会话。受影响的用户须满足新策略并重新登录。",
      body: { book, testVersion: data.testVersion },
      path: "policies",
      version: data.version,
      accept: "确认发布",
      success: "策略已发布。",
      after: done,
    });
  return (
    <>
      <Title title="发布前检查" sub={label}>
        <Button variant="outline" onClick={back}>
          返回编辑
        </Button>
      </Title>
      <Metrics
        items={[
          [
            "新增可访问账户",
            new Set(
              rows
                .filter((r) => r.future.verdict === "allow" && r.current.verdict !== "allow")
                .map((r) => r.person.id),
            ).size,
            "按账户去重",
            "#changes",
          ],
          ["预计中断的会话", stopped, "按会话统计", "#changes"],
          [
            "需要重新登录",
            new Set(
              rows
                .filter((r) => r.recheck && r.stop && r.future.verdict === "allow")
                .map((r) => r.person.id),
            ).size,
            "登录条件已变化",
            "#changes",
          ],
        ]}
      />
      {errors.map((msg) => (
        <Notice key={msg} danger message={msg} />
      ))}
      <PolicyChanges data={data} book={book} apps={apps} />
      <div id="changes">
        <Panel title="受影响的访问" action={<small>截至 {when(data.at)}</small>}>
          <TableList
            heads={["账户", "应用", "当前", "发布后", "原因"]}
            rows={rows.map((r) => ({
              id: r.app.id + "." + r.person.id,
              cells: [
                r.person.name,
                r.app.name,
                verdict[r.current.verdict],
                r.stop ? "会话中断" : verdict[r.future.verdict],
                r.recheck && r.stop ? "需重新登录" : r.future.reason,
              ],
            }))}
            empty="模拟结果未显示访问变化或会话中断。"
          />
          <small>模拟时假设用户已连接私网并完成本次双重验证。会话数按当前记录估算。</small>
        </Panel>
      </div>
      <Regression data={data} book={book} />
      {blocked && (
        <Notice danger message="有用例失败或条件未知，无法发布。请核对策略、测试条件和预期结果。" />
      )}
      <div className="sa-buttons">
        <Button variant="outline" onClick={back}>
          返回编辑
        </Button>
        <Button disabled={blocked || !!errors.length} onClick={publish}>
          发布策略
        </Button>
      </div>
    </>
  );
}
