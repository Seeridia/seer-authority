import {
  type Application,
  type Book,
  confirmed,
  decide,
  dependencies,
  effective,
  policyMinutes,
  regress,
  warnings,
} from "@/lib/policy";
import type { Snapshot } from "./blocks";
import { hasAccessPath } from "./policy-draft";

export function affectedApps(published: Book, draft: Book, apps: Application[]) {
  return apps.filter((app) => dependencies(published, app) !== dependencies(draft, app));
}

type ImpactData = Pick<Snapshot, "book" | "people" | "sessions" | "at">;

function classifyDenial(book: Book, apps: Application[], lostAll: (app: Application) => boolean) {
  const closed: Application[] = [];
  const noMembers: Application[] = [];
  for (const app of apps) {
    if (!hasAccessPath(book, app)) closed.push(app);
    else if (lostAll(app)) noMembers.push(app);
  }
  return { closed, noMembers };
}

export function denialRisk(
  data: Pick<ImpactData, "book" | "people">,
  book: Book,
  apps: Application[],
) {
  // Editing only needs a warning. Stop as soon as any current account can enter.
  return classifyDenial(book, apps, (app) => {
    const allows = (source: Book) =>
      data.people.some((person) => decide(source, app, person, confirmed).verdict === "allow");
    return !allows(book) && allows(data.book);
  });
}

function compareAccess(data: ImpactData, book: Book, apps: Application[]) {
  const sessions = new Map<string, Map<string, Snapshot["sessions"]>>();
  for (const session of data.sessions) {
    let byUser = sessions.get(session.clientId);
    if (!byUser) {
      byUser = new Map();
      sessions.set(session.clientId, byUser);
    }
    const active = byUser.get(session.userId);
    if (active) active.push(session);
    else byUser.set(session.userId, [session]);
  }

  const now = Date.parse(data.at);
  const lostAll = new Set<string>();
  const rows = apps.flatMap((app) => {
    const before = effective(data.book, app);
    const after = effective(book, app);
    const limit = policyMinutes(app, after);
    const shortened = limit < policyMinutes(app, before);
    const privateOnly = !before.privateNetwork && after.privateNetwork;
    const newFactor = !before.mfa && after.mfa;
    const byUser = sessions.get(app.id);
    let hadMembers = false;
    let hasMembers = false;
    const changes = data.people.flatMap((person) => {
      const current = decide(data.book, app, person, confirmed);
      const future = decide(book, app, person, confirmed);
      hadMembers ||= current.verdict === "allow";
      hasMembers ||= future.verdict === "allow";
      const active = byUser?.get(person.id) ?? [];
      let recheck = 0;
      for (const session of active) {
        if (
          privateOnly ||
          (newFactor && !session.proof) ||
          (shortened && Date.parse(session.at) + limit * 60000 <= now)
        )
          recheck++;
      }
      const stop = future.verdict !== "allow" ? active.length : recheck;
      return current.verdict === future.verdict && !stop
        ? []
        : [{ app, person, current, future, stop, recheck }];
    });
    if (hadMembers && !hasMembers) lostAll.add(app.id);
    return changes;
  });
  return { rows, lostAll };
}

export function impact(data: ImpactData, book: Book, apps: Application[]) {
  return compareAccess(data, book, apps).rows;
}

export function summarizeImpact(rows: ReturnType<typeof impact>) {
  const gained = new Set<string>();
  const lost = new Set<string>();
  const reauth = new Set<string>();
  let stopped = 0;
  for (const { person, current, future, stop } of rows) {
    if (future.verdict === "allow") {
      if (current.verdict !== "allow") gained.add(person.id);
      if (stop) reauth.add(person.id);
    } else if (current.verdict === "allow") lost.add(person.id);
    stopped += stop;
  }
  return { gained: gained.size, lost: lost.size, stopped, reauth: reauth.size };
}

export function regressionResults(data: Pick<Snapshot, "apps" | "people" | "tests">, book: Book) {
  const results = regress(book, data.apps, data.people, data.tests);
  let passed = 0;
  let unknown = 0;
  for (const result of results) {
    if (result.passed) passed++;
    else if (result.verdict === "unknown") unknown++;
  }
  const failed = results.length - passed - unknown;
  return { results, passed, failed, unknown, blocked: passed !== results.length };
}

export function reviewPolicy(data: ImpactData & Pick<Snapshot, "apps" | "tests">, book: Book) {
  const apps = affectedApps(data.book, book, data.apps);
  const { rows, lostAll } = compareAccess(data, book, apps);
  return {
    apps,
    rows,
    totals: summarizeImpact(rows),
    ...classifyDenial(book, apps, (app) => lostAll.has(app.id)),
    errors: apps.flatMap((app) =>
      warnings(book, app, data.people).map((message) => ({ app, message })),
    ),
    regression: regressionResults(data, book),
  };
}
