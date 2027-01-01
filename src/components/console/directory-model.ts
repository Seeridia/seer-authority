import type { membershipReview } from "@/lib/membership";
import { type Application, type Book, decide, type Subject } from "@/lib/policy";
import type { Snapshot, UserRow } from "./blocks";
import type { Group, User } from "./model";
import { missingEvidence, testReturn, unknown } from "./policy-simulation";

type Query = Pick<URLSearchParams, "get" | "getAll" | "has">;

export function groupForLink(groups: Group[], params: Query) {
  const keys = params.getAll("group");
  if (!keys.length) return groups[0];
  if (keys.length === 1 && keys[0]) return groups.find((group) => group.key === keys[0]);
}

// Expiration can change active membership even when the account version is unchanged.
export function currentMember(people: UserRow[], user: Pick<User, "id" | "version" | "groups">) {
  return people.find(
    (person) =>
      person.id === user.id &&
      person.version === user.version &&
      person.groups.length === user.groups.length &&
      person.groups.every((key) => user.groups.includes(key)),
  );
}

export function accessEstimate(book: Book, app: Application, person: Subject) {
  const { verdict, reason } = decide(book, app, person, unknown);
  const missing = verdict === "unknown" ? missingEvidence(book, app, person, unknown) : [];
  return { verdict, reason: missing.length ? `缺少${missing.join("、")}` : reason };
}

export function membershipImpact({ rows }: ReturnType<typeof membershipReview>) {
  const changes: typeof rows = [];
  const unchanged: typeof rows = [];
  const lost = new Set<string>();
  let gained = 0;
  for (const row of rows) {
    const { before, after } = row;
    if (row.gained) gained++;
    if (before.verdict === "allow" && after.verdict !== "allow") lost.add(row.app.id);
    if (row.shadowed.length || before.verdict !== after.verdict || before.reason !== after.reason)
      changes.push(row);
    else unchanged.push(row);
  }
  return { changes, unchanged, gained, lost };
}

export function accessLog(actor: string, target?: string, group?: string) {
  const query = new URLSearchParams({ action: "app.access", actor });
  if (target) query.set("target", target);
  query.set("from", group ? "group" : "user");
  if (group) query.set("group", group);
  return `/admin/audit?${query}`;
}

// Return to the original subject, never to a URL supplied by a filter.
export function auditReturn(params: Query) {
  const test = testReturn(params);
  if (test) return { href: test, label: "返回测试" };
  if (
    ["from", "action", "actor", "target", "group", "operationId"].some(
      (key) => params.getAll(key).length > 1,
    )
  )
    return;
  const from = params.get("from");
  const access = params.get("action") === "app.access";
  const id = params.get(access ? "actor" : "target");
  const valid = /^[\w-]{1,128}$/;
  const app = params.get("target");
  const anchor = app && valid.test(app) ? `#application-access-${app}` : "#application-access";
  if (from === "user" && id && valid.test(id)) {
    return {
      href: `/admin/users/${id}${access ? anchor : ""}`,
      label: "返回用户详情",
    };
  }
  const group = params.get("group");
  if (from === "group" && access && group && /^[a-z][a-z0-9-]{1,62}$/.test(group)) {
    return { href: `/admin/groups?group=${group}${anchor}`, label: "返回成员与应用" };
  }
  if (from === "deliveries" && valid.test(params.get("operationId") ?? "")) {
    return { href: "/admin/deliveries", label: "返回操作与通知" };
  }
}

export function deniedActivity({ daily, at }: Pick<Snapshot, "daily" | "at">) {
  // The API groups events by Shanghai calendar day and includes a partial eighth day.
  const offset = 8 * 3600_000;
  const firstDay = (Math.floor((Date.parse(at) + offset) / 86400_000) - 6) * 86400_000;
  const since = new Date(firstDay - offset).toISOString();
  const days = new Map<string, number>(
    Array.from(
      { length: 7 },
      (_, i) => [new Date(firstDay + i * 86400_000).toISOString().slice(0, 10), 0] as const,
    ),
  );
  const apps = new Map<string | null, number>();
  let total = 0;
  for (const { day, clientId, decision, count } of daily) {
    if (decision !== "denied" || !days.has(day)) continue;
    days.set(day, (days.get(day) ?? 0) + count);
    apps.set(clientId, (apps.get(clientId) ?? 0) + count);
    total += count;
  }
  return { total, since, days: [...days], apps: [...apps].sort((a, b) => b[1] - a[1]) };
}
