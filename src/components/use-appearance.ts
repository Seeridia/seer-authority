"use client";

import { useCallback, useEffect, useState } from "react";

export const illustrations = {
  a: "花序",
  b: "日行",
  c: "星轨",
  d: "拼合",
  e: "蓝庭",
  f: "晚汐",
  g: "月门",
  h: "回环",
};
export type Illustration = keyof typeof illustrations;
export type Mode = "system" | "dark" | "light";

export function useAppearance() {
  const [mode, select] = useState<Mode>("system");
  const [dark, setDark] = useState(false);
  const [visual, setVisual] = useState<Illustration>("a");
  const [fixed, pin] = useState(false);
  const [localOnly, limit] = useState(false);

  const apply = useCallback((value: Mode) => {
    const next =
      value === "dark" ||
      (value === "system" && matchMedia("(prefers-color-scheme: dark)").matches);
    document.documentElement.classList.toggle("dark", next);
    select(value);
    setDark(next);
  }, []);

  useEffect(() => {
    const root = document.documentElement;
    function sync() {
      try {
        const stored = localStorage.getItem("seer.mode");
        const theme = localStorage.getItem("seer.theme");
        apply(stored === "light" || stored === "dark" ? stored : "system");
        const pinned = !!theme && Object.hasOwn(illustrations, theme);
        pin(pinned);
        if (pinned) root.dataset.visual = theme;
      } catch {
        limit(true);
        setDark(root.classList.contains("dark"));
      }
      setVisual(root.dataset.visual as Illustration);
    }
    sync();
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [apply]);

  useEffect(() => {
    if (mode !== "system") return;
    const media = matchMedia("(prefers-color-scheme: dark)");
    const sync = () => apply("system");
    media.addEventListener("change", sync);
    return () => media.removeEventListener("change", sync);
  }, [mode, apply]);

  function setMode(value: Mode) {
    apply(value);
    try {
      if (value === "system") localStorage.removeItem("seer.mode");
      else localStorage.setItem("seer.mode", value);
    } catch {
      limit(true);
    }
  }
  function setTheme(theme: Illustration | null) {
    const next = theme ?? visual;
    pin(!!theme);
    setVisual(next);
    document.documentElement.dataset.visual = next;
    try {
      if (theme) localStorage.setItem("seer.theme", theme);
      else localStorage.removeItem("seer.theme");
      sessionStorage.setItem("seer.visual", next);
    } catch {
      limit(true);
    }
  }
  return { mode, dark, visual, fixed, localOnly, setMode, setTheme };
}
