"use client";
import { ArrowLeft, ArrowRight, ListChecks, PanelsTopLeft, UserRound } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { type MouseEvent, useEffect, useRef, useState } from "react";
import { AccountLink } from "@/components/account-link";
import { Button } from "@/components/ui/button";
import { Notice, useResource, when } from "@/components/workspace";
import {
  type Application,
  type Book,
  type Decision,
  decide,
  type Evidence,
  type TestCase,
  testSchema,
} from "@/lib/policy";
import { Panel, type Snapshot, Title, type UserRow, verdict } from "./blocks";
import styles from "./checks.module.css";
import { Status, Task } from "./common";
import { decisions, distinctLabel, type Event, type Page, reasons, short } from "./model";
import { PolicyConflict } from "./policy-changes";
import { samePolicy } from "./policy-draft";
import { DecisionTrace, newTab, Regression, tones } from "./policy-results";
import {
  caseName,
  caseOutcome,
  missingEvidence,
  networkNames,
  proofNames,
  type Scenario,
  saveCase,
  startingPoint,
  testReturn,
  unknown,
} from "./policy-simulation";
import { useAdmin } from "./proof";
import { useDraftGuard } from "./use-draft-guard";

export { impact } from "./policy-impact";
export { Regression } from "./policy-results";
export { Review } from "./policy-review";
export { testReturn } from "./policy-simulation";

function NextStep({
  app,
  person,
  decision,
  keepPage,
  simulate,
}: {
  app: Application;
  person: UserRow;
  decision: Decision;
  keepPage: boolean;
  simulate: (change: Partial<Evidence>) => void;
}) {
  const { admin } = useAdmin();
  const client = `/admin/clients/${encodeURIComponent(app.id)}`;
  const user = `/admin/users/${encodeURIComponent(person.id)}`;
  const link = (href: string, label: string) => (
    <a className="adm-link" href={href} {...(keepPage ? newTab : {})}>
      {label}
      {keepPage && "（新标签页）"}
    </a>
  );
  if (!app.enabled || (app.unavailable && !person.disabled))
    return link(`${client}?tab=config`, "查看应用配置");
  if (person.disabled) return link(user, "查看账户状态");
  if (!decision.trace.length) {
    switch (decision.reason) {
      case "缺少网络信息":
        return (
          <button
            className="adm-link"
            type="button"
            onClick={() => document.getElementById("test-network")?.focus()}
          >
            补充网络条件
          </button>
        );
      case "需要连接私网":
        return (
          <button
            className="adm-link"
            type="button"
            onClick={() => simulate({ network: "private" })}
          >
            模拟已连接私网
          </button>
        );
      case "缺少验证记录":
        return (
          <button
            className="adm-link"
            type="button"
            onClick={() => document.getElementById("test-proof")?.focus()}
          >
            补充本次验证状态
          </button>
        );
      case "需要本次双重验证":
        return (
          <button
            className="adm-link"
            type="button"
            onClick={() => simulate({ proof: "verified" })}
          >
            模拟本次已完成双重验证
          </button>
        );
      case "尚未开启双重验证":
        return (
          <>
            <p>请让账户本人在安全设置中开启双重验证。更改本次模拟条件不会开启此功能。</p>
            {person.id === admin.userId ? (
              <AccountLink className="adm-link" href="/account/security" {...newTab}>
                打开我的安全设置（新标签页）
              </AccountLink>
            ) : (
              link(user, "查看账户验证状态")
            )}
          </>
        );
      case "未满足管理应用的成员或邮箱要求":
        return link(user, "核对权限组和邮箱状态");
    }
  }
  return link(`${client}?tab=access`, keepPage ? "查看已发布的访问策略" : "查看应用访问策略");
}

export function Tests({
  data,
  book: editorBook,
  version = data.version,
  initialApp,
  back,
}: {
  data: Snapshot;
  book?: Book;
  version?: number;
  initialApp?: string;
  back?: () => void;
}) {
  const params = useSearchParams();
  const { confirm, revision } = useAdmin();
  const book = editorBook ?? data.book;
  const embedded = editorBook !== undefined || initialApp !== undefined;
  const conflict = version !== data.version;
  const draft = conflict || !samePolicy(book, data.book);
  const [start] = useState(() => startingPoint(data, params, embedded, initialApp));
  const [saved, setSaved] = useState(() => data.tests.find((test) => test.id === start.caseId));
  const [receipt, setReceipt] = useState<{ message: string; version: number }>();
  const [discard, askDiscard] = useState(false);
  const [list, showList] = useState(false);
  const listTrigger = useRef<HTMLButtonElement | null>(null);
  const listBack = useRef<HTMLButtonElement>(null);
  const saveForm = useRef<HTMLDetailsElement>(null);
  const returnTo = useRef<{ receipt: boolean; open: boolean; scroll: number }>(undefined);
  function openList(fromReceipt = false) {
    returnTo.current = {
      receipt: fromReceipt,
      open: !!saveForm.current?.open,
      scroll: window.scrollY,
    };
    showList(true);
  }
  useEffect(() => {
    if (list) {
      listBack.current?.focus();
      listBack.current?.scrollIntoView({ block: "nearest" });
    } else if (returnTo.current) {
      if (saveForm.current) saveForm.current.open = returnTo.current.open;
      const target = returnTo.current.receipt ? document.getElementById("saved-case") : null;
      (target ?? listTrigger.current)?.focus({ preventScroll: true });
      window.scrollTo(0, returnTo.current.scroll);
      returnTo.current = undefined;
    }
  }, [list]);
  const awaitingRefresh = receipt?.version === data.testVersion;
  const latest = saved && data.tests.find((test) => test.id === saved.id);
  const caseChanged =
    !!saved &&
    !awaitingRefresh &&
    (!latest ||
      (Object.keys(saved) as (keyof TestCase)[]).some((key) => saved[key] !== latest[key]));
  const [{ clientId, userId, network, proof, issue }, setConditions] = useState<
    Scenario & { issue: string }
  >(start);
  const [expected, setExpected] = useState<Exclude<TestCase["expected"], "unknown"> | "">("");
  const [enteredName, setName] = useState<string>();
  const name = enteredName ?? saved?.name ?? "";
  const app = data.apps.find((a) => a.id === clientId);
  const appName = app && (distinctLabel(app, data.apps) || app.id);
  const person = data.people.find((u) => u.id === userId);
  const sourceApp = data.apps.find((a) => a.id === start.clientId);
  const sourcePerson = data.people.find((u) => u.id === start.userId);
  const fromEvent =
    start.event && !!app && !!person && app === sourceApp && person === sourcePerson;
  const unsaved =
    !!expected ||
    name !== (saved?.name ?? "") ||
    (!!saved &&
      (saved.clientId !== clientId ||
        saved.userId !== userId ||
        saved.proof !== proof ||
        saved.network !== network));
  useDraftGuard(unsaved);
  const keepPage = embedded || unsaved || caseChanged;
  const query =
    app && person
      ? new URLSearchParams({
          actor: person.id,
          target: app.id,
          action: "app.access",
        })
      : null;
  const recent = useResource<Page<Event>>(query ? `admin/audit?${query}&limit=1` : null, revision);
  const last = recent.data?.items[0];
  const audit = new URLSearchParams(query ?? undefined);
  audit.set("from", keepPage ? "test-tab" : "tests");
  if (!keepPage) {
    audit.set("network", network);
    audit.set("proof", proof);
    if (saved) audit.set("case", saved.id);
  }
  const result = useRef<HTMLDivElement>(null);
  const records = useRef<HTMLAnchorElement>(null);
  function rememberTest(e: MouseEvent<HTMLAnchorElement>) {
    if (keepPage || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const href = testReturn(audit);
    if (!href) return;
    window.history.replaceState(
      {
        ...window.history.state,
        seerTestScroll: e.currentTarget === records.current ? window.scrollY : undefined,
      },
      "",
      href,
    );
  }
  useEffect(() => {
    if (embedded || location.hash !== "#test-result") return;
    // The snapshot mounts after navigation, often after native scroll restoration.
    const position = window.history.state?.seerTestScroll;
    if (Number.isFinite(position) && records.current) {
      records.current.focus({ preventScroll: true });
      window.scrollTo(0, position);
    } else {
      result.current?.focus({ preventScroll: true });
      result.current?.scrollIntoView({ block: "start" });
    }
  }, [embedded]);
  const decision = app && person && decide(book, app, person, { proof, network });
  const missing =
    decision?.verdict === "unknown" && app && person
      ? missingEvidence(book, app, person, { proof, network })
      : [];
  const hit =
    decision?.trace.findIndex((entry) => entry.result === "允许" || entry.result === "阻止") ?? -1;
  const fallback =
    person && appName && expected ? caseName(person.name, appName, verdict[expected]) : "";
  const validName = testSchema.shape.name.safeParse(name.trim() || fallback).success;
  const mismatch =
    expected && decision && decision.verdict !== "unknown" && decision.verdict !== expected;
  const full = !saved && data.tests.length >= 200;
  const locked = conflict || caseChanged || awaitingRefresh || full || !validName;
  function change(value: Partial<Scenario>) {
    if (!awaitingRefresh) setReceipt(undefined);
    setConditions((current) => ({ ...current, ...value, issue: "" }));
  }
  function save() {
    if (!decision || decision.verdict === "unknown" || !expected || locked) return;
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
      summary:
        `「${row.name}」预期${verdict[expected]}，本次模拟为${verdict[decision.verdict]}。` +
        (mismatch
          ? "该用例未通过，保存后将阻止不符合预期的策略发布。"
          : "发布策略前会自动检查此用例。"),
      method: "PUT",
      version: data.testVersion,
      body: { tests: saveCase(data.tests, row) },
      path: "policies/tests",
      success: "测试用例已保存。",
      after: () => {
        if (saved) setSaved(row);
        setReceipt({
          version: data.testVersion,
          message: `已保存「${row.name}」。保存时的模拟${mismatch ? "未通过，未满足该预期的策略无法发布。" : "通过。"}`,
        });
        setExpected("");
        setName(undefined);
      },
    });
  }
  const basis = (draft ? "策略草稿 · 基于已发布 v" : "已发布 v") + version;
  if (list)
    return (
      <>
        <Title title="回归测试" sub={basis}>
          <Button ref={listBack} onClick={() => showList(false)}>
            {person || app || unsaved ? "返回模拟" : "新建模拟"}
          </Button>
        </Title>
        {conflict && <PolicyConflict data={data} draft={{ version, book }} />}
        <Regression data={data} book={book} manage keepPage={keepPage} />
      </>
    );
  return (
    <>
      {back && (
        <>
          <Button
            variant="outline"
            className="self-start"
            onClick={() => (unsaved ? askDiscard(true) : back())}
          >
            {draft ? "返回草稿" : "返回访问策略"}
          </Button>
          <Task
            open={discard}
            title="放弃未保存的用例？"
            description="返回后将丢失测试用例的输入。访问策略和已保存的用例不会改变。"
            close={() => askDiscard(false)}
          >
            <div className="sa-buttons">
              <Button variant="outline" onClick={() => askDiscard(false)}>
                继续编辑
              </Button>
              <Button variant="destructive" onClick={back}>
                放弃并返回
              </Button>
            </div>
          </Task>
        </>
      )}
      <Title
        title={app && person ? `${person.name} 访问 ${appName}` : "访问检查"}
        sub={`${basis} · 按当前账户状态和所选条件模拟，不会发起真实访问。`}
      >
        <div className="sa-buttons">
          {!embedded &&
            !start.caseId &&
            (fromEvent || (!start.event && (sourceApp || sourcePerson))) && (
              <div className="sa-buttons">
                {sourceApp && !start.event && (
                  <a
                    className="adm-link"
                    href={`/admin/clients/${encodeURIComponent(sourceApp.id)}`}
                    {...(keepPage ? newTab : {})}
                  >
                    {!sourcePerson && <ArrowLeft aria-hidden="true" />}
                    {sourcePerson ? "应用详情" : "返回应用"}
                    {keepPage && "（新标签页）"}
                  </a>
                )}
                {sourcePerson && !start.event && (
                  <a
                    className="adm-link"
                    href={`/admin/users/${encodeURIComponent(sourcePerson.id)}`}
                    {...(keepPage ? newTab : {})}
                  >
                    {!sourceApp && <ArrowLeft aria-hidden="true" />}
                    {sourceApp ? "账户详情" : "返回账户"}
                    {keepPage && "（新标签页）"}
                  </a>
                )}
                {fromEvent && (
                  <a
                    className="adm-link"
                    href={`/admin/audit?${audit}`}
                    onClick={rememberTest}
                    {...(keepPage ? newTab : {})}
                  >
                    <ArrowLeft aria-hidden="true" />
                    返回访问记录{keepPage && "（新标签页）"}
                  </a>
                )}
              </div>
            )}
          <Button
            ref={listTrigger}
            disabled={awaitingRefresh}
            variant="outline"
            onClick={() => openList()}
          >
            回归测试
          </Button>
        </div>
      </Title>
      {conflict && <PolicyConflict data={data} draft={{ version, book }} />}
      {issue && <p role="status">{issue}</p>}
      {fromEvent && (
        <p>访问记录只提供账户和应用。记录中没有当时的网络和双重验证状态，请按需补充。</p>
      )}
      {saved && (
        <p>
          回归用例「{saved.name}」 · 原预期为{verdict[saved.expected]}。
        </p>
      )}
      {caseChanged && (
        <div className="sa-buttons">
          <Notice danger message="此用例已更新或删除，无法覆盖。本页输入已保留。" />
          <Button
            variant="outline"
            onClick={() => {
              setName(name);
              setSaved(undefined);
            }}
          >
            改为新建用例
          </Button>
        </div>
      )}
      <div className={`sa-split ${styles.test}`}>
        <Panel
          title="测试条件"
          action={
            (clientId || userId || network !== "unknown" || proof !== "unknown") && (
              <button
                type="button"
                onClick={() => {
                  change({ clientId: initialApp ?? "", userId: "", ...unknown });
                  document.getElementById(initialApp ? "test-user" : "test-app")?.focus();
                }}
              >
                清除条件
              </button>
            )
          }
        >
          <label>
            应用
            <span className={styles.select}>
              <PanelsTopLeft aria-hidden="true" />
              <select
                id="test-app"
                value={app?.id ?? ""}
                disabled={!!initialApp && !!sourceApp}
                onChange={(e) => change({ clientId: e.target.value })}
              >
                <option value="">请选择应用</option>
                {data.apps.map((x) => (
                  <option key={x.id} value={x.id}>
                    {distinctLabel(x, data.apps) || x.id}
                    {!x.enabled && "（未启用）"}
                  </option>
                ))}
              </select>
            </span>
          </label>
          {!data.apps.length ? (
            <p>
              尚无可测试的应用。
              <a href="/admin/setup?new=1" {...(keepPage ? newTab : {})}>
                添加应用
              </a>
            </p>
          ) : clientId && !app ? (
            <p role="status">指定的应用不存在，请重新选择。</p>
          ) : (
            app && !app.enabled && <p role="status">此应用尚未启用，模拟按停用状态判断。</p>
          )}
          <label>
            账户
            <span className={styles.select}>
              <UserRound aria-hidden="true" />
              <select
                id="test-user"
                value={person?.id ?? ""}
                onChange={(e) => change({ userId: e.target.value })}
              >
                <option value="">请选择账户</option>
                {data.people.map((x) => (
                  <option key={x.id} value={x.id}>
                    {x.name} · {x.username || short(x.id)}
                    {x.disabled && "（已停用）"}
                  </option>
                ))}
              </select>
            </span>
          </label>
          {person ? (
            <p>账户双重验证{person.mfa ? "已开启" : "未开启或未就绪"}。下方仅模拟本次验证。</p>
          ) : !data.people.length ? (
            <p>暂无可测试的账户。</p>
          ) : (
            userId && <p role="status">指定的账户不存在，请重新选择。</p>
          )}
          <div className={styles.conditions}>
            <label>
              网络
              <select
                id="test-network"
                value={network}
                onChange={(e) => change({ network: e.target.value as Evidence["network"] })}
              >
                {Object.entries(networkNames).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label>
              本次双重验证
              <select
                id="test-proof"
                value={proof}
                onChange={(e) => change({ proof: e.target.value as Evidence["proof"] })}
              >
                {Object.entries(proofNames).map(([key, label]) => (
                  <option value={key} key={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
          </div>
          <fieldset className={styles.presets}>
            <legend>快速设置条件</legend>
            {(
              [
                ["私网 · 已验证", "private", "verified"],
                ["私网 · 未验证", "private", "missing"],
                ["公网 · 已验证", "public", "verified"],
                ["公网 · 未验证", "public", "missing"],
              ] as const
            ).map(([label, a, b]) => (
              <Button
                key={label}
                variant="outline"
                type="button"
                aria-pressed={a === network && b === proof}
                onClick={() => {
                  if (a !== network || b !== proof) change({ network: a, proof: b });
                }}
              >
                {label}
              </Button>
            ))}
          </fieldset>
        </Panel>
        <div className="sa-stack">
          <div id="test-result" ref={result} className={styles.result} tabIndex={-1}>
            <Panel
              title="模拟结果"
              action={
                decision && (
                  <Status tone={tones[decision.verdict]}>{verdict[decision.verdict]}</Status>
                )
              }
            >
              <div role="status" aria-atomic="true">
                {decision && person && app ? (
                  <>
                    <p className={styles.subject}>
                      {person.name} 访问 {appName}
                    </p>
                    <span className="sr-only">{verdict[decision.verdict]}。</span>
                    <strong>
                      {hit >= 0 ? `命中第 ${hit + 1} 条「${decision.reason}」` : decision.reason}
                    </strong>
                    {missing.length > 0 && <p>待补充 · {missing.join("、")}</p>}
                    <p>
                      {basis} · {network === "unknown" ? "网络未知" : networkNames[network]} ·
                      本次验证{proofNames[proof]}
                    </p>
                  </>
                ) : (
                  <div className={styles.empty}>
                    <ListChecks aria-hidden="true" />
                    <strong>
                      {app
                        ? "请选择要测试的账户。"
                        : person
                          ? "请选择要访问的应用。"
                          : "请选择应用和账户"}
                    </strong>
                    <p>选择后自动显示模拟结果。</p>
                  </div>
                )}
              </div>
              {decision && person && app && (
                <>
                  <NextStep
                    app={app}
                    person={person}
                    decision={decision}
                    keepPage={keepPage}
                    simulate={(value) => {
                      change(value);
                      result.current?.focus({ preventScroll: true });
                    }}
                  />
                  {decision.trace.length > 0 && (
                    <div>
                      <h3>规则匹配顺序</h3>
                      <DecisionTrace decision={decision} />
                    </div>
                  )}
                  <details ref={saveForm} className={styles.save}>
                    <summary>{saved ? "更新回归用例" : "保存为回归用例"}</summary>
                    <form
                      className="sa-stack"
                      method="post"
                      autoComplete="off"
                      onSubmit={(e) => {
                        e.preventDefault();
                        save();
                      }}
                    >
                      <p>
                        每次发布策略前都会检查所有用例。任一用例失败或条件未知，策略都无法发布。
                      </p>
                      <label>
                        预期结果
                        <select
                          value={expected}
                          required
                          aria-describedby="case-outcome"
                          onChange={(e) => setExpected(e.target.value as typeof expected)}
                        >
                          <option value="">请选择预期结果</option>
                          <option value="allow">允许</option>
                          <option value="deny">阻止</option>
                          <option value="verify">需要验证</option>
                        </select>
                      </label>
                      <div
                        id="case-outcome"
                        role="status"
                        aria-atomic="true"
                        data-state={mismatch ? "bad" : undefined}
                      >
                        {expected && (
                          <span className="sr-only">
                            预期为{verdict[expected]}，模拟为{verdict[decision.verdict]}。
                          </span>
                        )}
                        {caseOutcome(expected, decision.verdict)}
                      </div>
                      <label>
                        用例名称
                        <input
                          value={name}
                          maxLength={90}
                          placeholder={fallback || "留空则按账户、应用和预期结果命名"}
                          onChange={(e) => setName(e.target.value)}
                        />
                      </label>
                      {full && <p role="status">已达到 200 个用例的上限。</p>}
                      {expected && !validName && (
                        <p role="status">请输入 1 至 90 个可见字符作为用例名称。</p>
                      )}
                      <Button
                        type="submit"
                        disabled={locked || decision.verdict === "unknown" || !expected}
                      >
                        {saved ? "更新测试用例" : "保存测试用例"}
                      </Button>
                    </form>
                  </details>
                  <div role="status" aria-atomic="true" className={styles.receipt}>
                    {receipt && !expected && (
                      <>
                        <span>{receipt.message}</span>
                        <button
                          type="button"
                          id="saved-case"
                          disabled={awaitingRefresh}
                          onClick={() => openList(true)}
                        >
                          {awaitingRefresh ? "正在更新回归结果…" : "查看已保存的用例"}
                        </button>
                      </>
                    )}
                  </div>
                </>
              )}
            </Panel>
          </div>
          {query && person && app ? (
            <Panel
              title="最近访问记录"
              action={
                <a
                  ref={records}
                  href={`/admin/audit?${audit}`}
                  {...(keepPage ? newTab : {})}
                  onClick={rememberTest}
                >
                  查看访问记录{keepPage && "（新标签页）"}
                </a>
              }
            >
              {recent.error ? (
                <div className="sa-buttons">
                  <p>暂时无法获取最近访问记录。</p>
                  <button type="button" onClick={recent.retry}>
                    重新查询
                  </button>
                </div>
              ) : !recent.data || recent.refreshing ? (
                <p role="status">正在查询最近访问记录…</p>
              ) : last ? (
                <>
                  <div className="sa-line">
                    <span>
                      {when(last.at)}　{person.name} 访问 {appName}
                    </span>
                    <strong data-state={last.decision === "allowed" ? "ok" : "bad"}>
                      {decisions[last.decision]}
                    </strong>
                  </div>
                  <p>
                    {reasons[last.reason] ?? last.reason}
                    。记录反映当时的实际访问，策略和账户状态可能已变化。
                  </p>
                  <small>
                    请求 ID <code>{last.requestId}</code>
                  </small>
                </>
              ) : (
                <p>
                  暂无「{person.name}」访问「{appName}」的记录。模拟不会产生访问记录。
                </p>
              )}
            </Panel>
          ) : (
            <Panel title="模拟与实际访问">
              <p>更改条件不会改变账户或访问权限。实际登录情况可在活动记录中查看。</p>
              <a
                className={styles.audit}
                href="/admin/audit?action=app.access"
                {...(keepPage ? newTab : {})}
              >
                查看访问记录{keepPage && "（新标签页）"} <ArrowRight size={16} aria-hidden="true" />
              </a>
            </Panel>
          )}
        </div>
      </div>
    </>
  );
}
