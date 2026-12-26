"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { sdkVersions, version, type Lang, type SdkVersion } from "@/lib/navigation";
import { Asset } from "./asset";

const key = "seer-docs-version";
const Preferences = createContext<{ release: SdkVersion; select: (value: SdkVersion) => void }>({
  release: version, select: () => {},
});
export const useVersion = () => useContext(Preferences);

export function readPreference(name: string) {
  try { return localStorage.getItem(name); } catch { return null; }
}
export function savePreference(name: string, value: string) {
  try { localStorage.setItem(name, value); } catch { /* Private browsing */ }
}

export function VersionProvider({ children }: { children: ReactNode }) {
  const [release, setRelease] = useState<SdkVersion>(version);
  useEffect(() => {
    function sync() {
      const value = new URLSearchParams(location.search).get("version") ?? readPreference(key);
      const valid = sdkVersions.find(v => v === value) ?? version;
      setRelease(valid);
      savePreference(key, valid);
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  function select(value: SdkVersion) {
    const address = new URL(location.href);
    address.searchParams.set("version", value);
    history.replaceState(history.state, "", address);
    savePreference(key, value);
    setRelease(value);
  }
  return <Preferences.Provider value={{ release, select }}>{children}</Preferences.Provider>;
}

export function VersionPicker({ lang }: { lang: Lang }) {
  const { release, select } = useVersion();
  return <label className="version">SDK
    <select aria-label={lang === "zh" ? "SDK 版本" : "SDK version"} value={release}
      onChange={e => select(e.target.value as SdkVersion)}>
      {sdkVersions.map(v => <option key={v}>{v}</option>)}
    </select>
    <Asset name="down"/>
  </label>;
}
