"use client";

import { Moon, Sun } from "lucide-react";
import { Button } from "@/components/ui/button";
import { useAppearance } from "@/components/use-appearance";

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
  const { dark, mode, setMode } = useAppearance();
  const label = dark ? "切换到浅色模式" : "切换到深色模式";
  return (
    <Button
      type="button"
      variant="ghost"
      size="icon"
      className="seer-theme-button"
      disabled={!mode}
      aria-label={label}
      title={label}
      onClick={() => setMode(dark ? "light" : "dark")}
    >
      <Moon className="moon" aria-hidden="true" strokeWidth={1.7} />
      <Sun className="sun" aria-hidden="true" strokeWidth={1.7} />
    </Button>
  );
}
