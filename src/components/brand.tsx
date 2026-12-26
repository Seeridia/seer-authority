"use client";

import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";
import { Button } from "@/components/ui/button";

export function Brand({ size = "header" }: { size?: "full" | "header" | "compact" | "mark" }) {
  return (
    <span
      className="seer-brand"
      data-size={size}
      lang="en"
      aria-hidden={size === "mark" || undefined}
    >
      {size !== "mark" && "SEER Authority"}
    </span>
  );
}

export function ThemeToggle() {
  const [dark, setDark] = useState(false);
  useEffect(() => {
    const root = document.documentElement;
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    function sync() {
      let pref: string | null = null;
      try {
        pref = localStorage.getItem("seer.mode");
      } catch {
        /* Storage is optional. */
      }
      const next = pref === "dark" || (pref !== "light" && media.matches);
      root.classList.toggle("dark", next);
      setDark(next);
    }
    sync();
    media.addEventListener("change", sync);
    window.addEventListener("storage", sync);
    return () => {
      media.removeEventListener("change", sync);
      window.removeEventListener("storage", sync);
    };
  }, []);
  const label = dark ? "切换到浅色模式" : "切换到深色模式";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="seer-theme-button"
      aria-label={label}
      title={label}
      onClick={() => {
        const next = document.documentElement.classList.toggle("dark");
        setDark(next);
        try {
          localStorage.setItem("seer.mode", next ? "dark" : "light");
        } catch {
          /* Keep this tab usable. */
        }
      }}
    >
      <Moon className="moon" aria-hidden="true" strokeWidth={1.7} />
      <Sun className="sun" aria-hidden="true" strokeWidth={1.7} />
    </Button>
  );
}
