"use client";

import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { isPreviewVersion, sdkVersions, version, type Lang, type SdkVersion } from "@/lib/navigation";
import { carryStack, defaults, guideParams, pairId, readFilters, readingHref, selectedPair, type Filters } from "@/lib/reading";
import { guideMode } from "@/lib/examples";
import { Asset } from "./asset";
import { alignAnchor, keepPosition, readingTarget } from "./position";

const key = "seer-docs-version";
const pairKey = "seer-docs-pair";

type Reading = {
  release: SdkVersion;
  unsupported: boolean;
  filters: Filters;
  select: (value: SdkVersion) => void;
  change: (patch: Partial<Filters>) => void;
  reset: () => void;
};
const Preferences = createContext<Reading | null>(null);
export function useVersion() {
  const preferences = useContext(Preferences);
  if (!preferences) throw Error("Missing VersionProvider");
  return preferences;
}

export function DocLink({ href = "", ...props }: ComponentProps<"a">) {
  const { release, filters } = useVersion();
  return <a href={readingHref(href, filters, release)} {...props}/>;
}

export function readPreference(name: string) {
  try { return localStorage.getItem(name); } catch { return null; }
}
export function savePreference(name: string, value: string) {
  try { localStorage.setItem(name, value); } catch { /* Private browsing */ }
}

export function pageAddress(release: SdkVersion, filters: Filters, query?: string) {
  const address = new URL(location.origin + location.pathname);
  const guide = document.getElementById("route-link")?.dataset.query;
  address.search = query ?? guide ?? "";
  address.searchParams.set("version", release);
  if (!guide && !query) {
    carryStack(address.searchParams, filters, release);
    const front = document.querySelector<HTMLElement>("[data-front]")?.dataset.front;
    if (front) address.searchParams.set("frontend", front);
    const pkg = document.querySelector<HTMLElement>("[data-package]")?.dataset.package;
    if (pkg) address.searchParams.set("package", pkg);
    const framework = document.querySelector<HTMLSelectElement>("select[data-framework]");
    if (framework?.value && (framework.value !== "express" || new URLSearchParams(location.search).has("framework"))) {
      address.searchParams.set("framework", framework.value);
    }
  }
  address.hash = query !== undefined ? (address.searchParams.has("pair") ? "selected-guide" : "")
    : readingTarget()?.id ?? "";
  return address;
}

export function VersionProvider({ path, children }: { path: string; children: ReactNode }) {
  const [release, setRelease] = useState<SdkVersion>(version);
  const [unsupported, setUnsupported] = useState(false);
  const [filters, setFilters] = useState(defaults);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    function sync() {
      const params = new URLSearchParams(location.search);
      const requested = params.get("version");
      const value = requested ?? readPreference(key);
      const valid = sdkVersions.find(v => v === value);
      setUnsupported(requested !== null && !valid);
      const current = valid ?? version;
      setRelease(current);
      if (valid) savePreference(key, valid);
      const next = readFilters(params, readPreference(pairKey), path);
      const pair = selectedPair(next);
      if (pair && (params.has("pair") || (path === "quickstarts" && (next.frontend || next.backend || next.status)))) {
        savePreference(pairKey, pairId(pair));
      }
      if (next.mode && !guideMode(next.mode, current)) {
        params.delete("mode");
        history.replaceState(history.state, "", location.pathname + (params.size ? "?" + params : "") + location.hash);
      }
      setFilters(next);
      setHydrated(true);
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, [path]);

  useEffect(() => {
    if (hydrated) alignAnchor();
  }, [hydrated]);

  function select(value: SdkVersion) {
    keepPosition();
    const address = new URL(location.href);
    carryStack(address.searchParams, filters, value);
    if (!isPreviewVersion(value)) address.searchParams.delete("package");
    const mode = guideMode(filters.mode, value);
    if (mode) address.searchParams.set("mode", mode);
    else address.searchParams.delete("mode");
    address.searchParams.set("version", value);
    history.replaceState(history.state, "", address);
    savePreference(key, value);
    setRelease(value);
    setUnsupported(false);
  }
  function change(patch: Partial<Filters>) {
    keepPosition();
    const next = { ...filters, ...patch };
    const pair = selectedPair(next);
    next.pair = pair ? pairId(pair) : "";
    const params = guideParams(next, release);
    setUnsupported(false);
    if (path !== "quickstarts" && next.packages === defaults.packages) params.delete("packages");
    if (path === "components" && pair) params.set("frontend", pair.front);
    history.replaceState(history.state, "", location.pathname + "?" + params + location.hash);
    savePreference(pairKey, next.pair);
    setFilters(next);
  }
  function reset() {
    setUnsupported(false);
    savePreference(pairKey, "");
    history.replaceState(history.state, "", location.pathname + (release !== version ? "?version=" + release : ""));
    setFilters(defaults);
  }
  return <Preferences.Provider value={{ release, unsupported, filters, select, change, reset }}>{children}</Preferences.Provider>;
}

export function VersionNotice({ lang }: { lang: Lang }) {
  const { release, unsupported, select } = useVersion();
  if (!unsupported) return null;
  return <div role="status" className="container notice version-notice">
    <span>{lang === "zh" ? `链接中的 SDK 版本暂无文档。当前显示 SDK ${release}。可在页面上的 SDK 选择器或手机菜单中选择已收录版本。` : `No documentation is available for the requested SDK version. Showing SDK ${release}. Choose an available SDK version on this page or in the mobile menu.`}</span>
    <button type="button" className="inline" onClick={() => select(release)}>{lang === "zh" ? "在网址中使用此版本" : "Use this version in the URL"}</button>
  </div>;
}

export function VersionPicker({ lang }: { lang: Lang }) {
  const { release, select } = useVersion();
  return <label className="version">SDK
    <select aria-label={lang === "zh" ? "SDK 版本" : "SDK version"} value={release}
      onChange={e => select(e.target.value as SdkVersion)}>
      {sdkVersions.map(v => <option key={v} value={v}>{v}</option>)}
    </select>
    {isPreviewVersion(release) && <small>{lang === "zh" ? "预发布" : "Prerelease"}</small>}
    <Asset name="down"/>
  </label>;
}
