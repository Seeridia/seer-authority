"use client";

import { createContext, useContext, useEffect, useState, type ComponentProps, type ReactNode } from "react";
import { isPreviewVersion, sdkVersions, version, type Lang, type SdkVersion } from "@/lib/navigation";
import { Asset } from "./asset";

const key = "seer-docs-version";
const Preferences = createContext<{ release: SdkVersion; unsupported: boolean; select: (value: SdkVersion) => void }>({
  release: version, unsupported: false, select: () => {},
});
export const useVersion = () => useContext(Preferences);

// Keep a shared version in the URL even if the reader blocks local storage.
export function DocLink({ href = "", ...props }: ComponentProps<"a">) {
  const { release } = useVersion();
  if (release !== version && href.startsWith("/") && !href.startsWith("//")) {
    const [path, hash] = href.split("#");
    if (!/[?&]version=/.test(path)) href = path + (path.includes("?") ? "&" : "?") +
      "version=" + release + (hash ? "#" + hash : "");
  }
  return <a href={href} {...props}/>;
}

export function readPreference(name: string) {
  try { return localStorage.getItem(name); } catch { return null; }
}
export function savePreference(name: string, value: string) {
  try { localStorage.setItem(name, value); } catch { /* Private browsing */ }
}

export function VersionProvider({ children }: { children: ReactNode }) {
  const [release, setRelease] = useState<SdkVersion>(version);
  const [unsupported, setUnsupported] = useState(false);
  useEffect(() => {
    function sync() {
      const requested = new URLSearchParams(location.search).get("version");
      const value = requested ?? readPreference(key);
      const valid = sdkVersions.find(v => v === value);
      setUnsupported(requested !== null && !valid);
      setRelease(valid ?? version);
      if (valid) savePreference(key, valid);
    }
    sync();
    window.addEventListener("popstate", sync);
    return () => window.removeEventListener("popstate", sync);
  }, []);
  function select(value: SdkVersion) {
    const address = new URL(location.href);
    if (!isPreviewVersion(value)) address.searchParams.delete("package");
    address.searchParams.set("version", value);
    history.replaceState(history.state, "", address);
    savePreference(key, value);
    setRelease(value);
    setUnsupported(false);
  }
  return <Preferences.Provider value={{ release, unsupported, select }}>{children}</Preferences.Provider>;
}

export function VersionNotice({ lang }: { lang: Lang }) {
  const { release, unsupported, select } = useVersion();
  if (!unsupported) return null;
  return <div role="status" className="container notice">
    {lang === "zh" ? `链接中的 SDK 版本暂无文档。当前显示 SDK ${release}。` : `No documentation is available for the requested SDK version. Showing SDK ${release}. `}
    <button className="inline" onClick={() => select(release)}>{lang === "zh" ? "在网址中使用此版本" : "Use this version in the URL"}</button>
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
