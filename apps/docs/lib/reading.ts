import {
  backends,
  defaultPackageSource,
  frontends,
  guideMode,
  matrix,
  type PackageSource,
  type Pair,
  packageSources,
} from "./examples";
import { type SdkVersion, sdkVersions, version } from "./navigation";

export const pairId = (pair: Pair) => pair.front + "-" + pair.back;
const choices = {
  frontend: Object.keys(frontends),
  backend: Object.keys(backends),
  status: ["preview", ...matrix.map((p) => p.status)],
  pair: matrix.map(pairId),
  identity: ["existing"],
  access: ["enhanced"],
  mode: ["redirect", "embedded"],
};

export type Filters = Record<keyof typeof choices, string> & { packages: PackageSource };
export const defaults: Filters = {
  frontend: "",
  backend: "",
  status: "",
  pair: "",
  identity: "",
  access: "",
  mode: "",
  packages: defaultPackageSource,
};

export function matches(filters: Filters) {
  return matrix.filter(
    (p) =>
      (!filters.frontend || p.front === filters.frontend) &&
      (!filters.backend || p.back === filters.backend) &&
      (filters.status === "preview"
        ? p.status !== "protocol"
        : !filters.status || p.status === filters.status),
  );
}

export function selectedPair(filters: Filters): Pair | undefined {
  const rows = matches(filters);
  return rows.find((p) => pairId(p) === filters.pair) ?? rows[0];
}

export function readFilters(params: URLSearchParams, saved: string | null, path: string) {
  const filters = { ...defaults };
  for (const name of Object.keys(choices) as (keyof typeof choices)[]) {
    if (name === "frontend" && path === "components") continue;
    const value = params.get(name);
    if (value && choices[name].includes(value)) filters[name] = value;
  }
  filters.packages =
    packageSources.find((s) => s === params.get("packages")) ?? defaultPackageSource;
  const previous = matrix.find((row) => pairId(row) === saved);
  if (path === "components" && !filters.pair) {
    const front = params.get("frontend");
    if (front && Object.hasOwn(frontends, front)) {
      filters.pair = pairId(pairForFront(front as Pair["front"], previous ?? matrix[0]));
    }
  }
  if (
    previous &&
    ["", "frameworks", "quickstarts", "embedded"].includes(path) &&
    !filters.pair &&
    !filters.frontend &&
    !filters.backend &&
    !filters.status
  )
    filters.pair = pairId(previous);
  return filters;
}

export function guideParams(filters: Filters, release: SdkVersion) {
  const pair = selectedPair(filters);
  const params = new URLSearchParams();
  for (const field of ["frontend", "backend", "status"] as const)
    if (filters[field]) params.set(field, filters[field]);
  if (pair) params.set("pair", pairId(pair));
  if (pair && pair.status !== "protocol") {
    if (filters.identity) params.set("identity", filters.identity);
    if (filters.access && pair.back !== "fastapi") params.set("access", filters.access);
    const mode = guideMode(filters.mode, release);
    if (mode) params.set("mode", mode);
    params.set("packages", filters.packages);
  }
  params.set("version", release);
  return params;
}

export function carryStack(params: URLSearchParams, filters: Filters, release: SdkVersion) {
  if (
    !(
      filters.pair ||
      filters.frontend ||
      filters.backend ||
      filters.status ||
      filters.mode ||
      filters.identity ||
      filters.access ||
      filters.packages !== defaultPackageSource
    )
  )
    return;
  const current = guideParams(filters, release);
  for (const key of ["pair", "mode", "identity", "access", "packages"]) {
    const value = current.get(key);
    if (value && !params.has(key) && !(key === "packages" && value === defaultPackageSource))
      params.set(key, value);
  }
}

// Only carry documented choices. Explicit destinations (e.g. indexed SDK packages)
// take precedence, and guide filters must never override a different stack.
export function readingHref(href: string, filters: Filters, release: SdkVersion) {
  if (!href.startsWith("/") || href.startsWith("//")) return href;
  const [route, hash] = href.split("#");
  const [path, query] = route.split("?");
  const params = new URLSearchParams(query);
  const explicit = ["pair", "frontend", "backend", "status"].some((key) => params.has(key));
  const pair = selectedPair(filters);
  if (
    !explicit &&
    pair &&
    (pair.status !== "protocol" || /\/(?:quickstarts|frameworks|embedded)\/$/.test(path))
  ) {
    carryStack(params, filters, sdkVersions.find((v) => v === params.get("version")) ?? release);
  }
  if (release !== version && !params.has("version")) params.set("version", release);
  return path + (params.size ? "?" + params : "") + (hash ? "#" + hash : "");
}

export function pairForFront(front: Pair["front"], previous: Pair) {
  const rows = matrix.filter((pair) => pair.front === front);
  return rows.find((pair) => pair.back === previous.back && pair.status !== "protocol") ?? rows[0];
}
