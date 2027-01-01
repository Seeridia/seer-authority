import {
  type Application,
  type Book,
  type Decision,
  type Evidence,
  effective,
  type Subject,
  type TestCase,
  testSchema,
} from "@/lib/policy";
import type { Snapshot } from "./blocks";

export const networkNames = { unknown: "未知", private: "已连接私网", public: "公网" };
export const proofNames = { unknown: "未知", verified: "已完成", missing: "未完成" };
export const unknown: Evidence = { network: "unknown", proof: "unknown" };
type Query = Pick<URLSearchParams, "get" | "getAll" | "has">;
export type Scenario = Pick<TestCase, "clientId" | "userId" | "network" | "proof">;
const auditId = /^[\w-]{1,128}$/;

export function missingEvidence(book: Book, app: Application, person: Subject, evidence: Evidence) {
  const binding = effective(book, app);
  const missing: string[] = [];
  if ((app.private || binding.privateNetwork) && evidence.network === "unknown")
    missing.push("网络环境");
  if ((app.managed || binding.mfa) && person.mfa && evidence.proof === "unknown")
    missing.push("本次双重验证");
  return missing;
}

export function caseName(person: string, app: string, expected: string) {
  // Leave room for both names and the expectation, even for long display names.
  const part = (value: string) =>
    value.length <= 40 ? value : `${value.slice(0, 39).toWellFormed()}…`;
  return `${part(person)} · ${part(app)} · ${expected}`;
}

export function caseOutcome(expected: TestCase["expected"] | "", actual: Decision["verdict"]) {
  if (actual === "unknown") return "请先补充缺少的模拟条件，再保存用例。";
  if (!expected) return "";
  return expected === actual
    ? "当前模拟符合预期。"
    : "当前模拟与预期不符。保存后，未通过此用例的策略将无法发布。";
}

export function saveCase(tests: TestCase[], row: TestCase) {
  return tests.some((test) => test.id === row.id)
    ? tests.map((test) => (test.id === row.id ? row : test))
    : [...tests, row];
}

// Rebuild only the test route. Never follow a URL or copy arbitrary filters from an audit link.
export function testReturn(params: Query) {
  if (params.get("from") !== "tests" || params.get("action") !== "app.access") return;
  if (
    ["from", "action", "target", "actor", "network", "proof", "case"].some(
      (key) => params.getAll(key).length > 1,
    )
  )
    return;
  const app = params.get("target") ?? "";
  const user = params.get("actor") ?? "";
  const network = testSchema.shape.network.safeParse(params.get("network"));
  const proof = testSchema.shape.proof.safeParse(params.get("proof"));
  const id = params.get("case");
  if (
    !auditId.test(app) ||
    !auditId.test(user) ||
    !network.success ||
    !proof.success ||
    (id !== null && !testSchema.shape.id.safeParse(id).success)
  )
    return;
  const query = new URLSearchParams({ app, user, network: network.data, proof: proof.data });
  if (id) query.set("case", id);
  return `/admin/tests?${query}#test-result`;
}

export function startingPoint(
  data: Pick<Snapshot, "tests">,
  params: Query,
  embedded: boolean,
  initialApp?: string,
) {
  const blank = { clientId: "", userId: "", ...unknown, caseId: "", event: false, issue: "" };
  // An editor supplies its own scope. URL fields may belong to the enclosing page.
  if (embedded) return { ...blank, clientId: initialApp ?? "" };
  const id = params.get("case");
  const event = params.get("event");
  const app = params.get("app");
  const user = params.get("user");
  const saved = data.tests.find((t) => t.id === id);
  const ambiguous = ["case", "app", "user", "event", "network", "proof"].some(
    (key) => params.getAll(key).length > 1,
  );
  if (
    ambiguous ||
    (id !== null && event !== null) ||
    (saved &&
      ((app !== null && app !== saved.clientId) ||
        (user !== null && user !== saved.userId) ||
        (params.has("network") && params.get("network") !== saved.network) ||
        (params.has("proof") && params.get("proof") !== saved.proof)))
  ) {
    return { ...blank, issue: "链接中的测试对象或条件有冲突，请重新选择。" };
  }
  if (id !== null && !saved) return { ...blank, issue: "未找到该回归用例，请重新选择测试对象。" };
  if (event !== null && (!app || !user || !auditId.test(event))) {
    return { ...blank, issue: "访问记录缺少有效的应用或账户，请重新选择。" };
  }
  const network = testSchema.shape.network.safeParse(params.get("network") ?? saved?.network);
  const proof = testSchema.shape.proof.safeParse(params.get("proof") ?? saved?.proof);
  return {
    ...blank,
    clientId: saved?.clientId ?? app ?? "",
    userId: saved?.userId ?? user ?? "",
    caseId: saved?.id ?? "",
    event: !!event,
    network: !event && network.success ? network.data : ("unknown" as const),
    proof: !event && proof.success ? proof.data : ("unknown" as const),
    issue:
      !event &&
      ((params.has("network") && !network.success) || (params.has("proof") && !proof.success))
        ? "无法识别的模拟条件已标为未知，请核对。"
        : "",
  };
}
