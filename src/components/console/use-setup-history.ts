"use client";

import { useEffect, useEffectEvent, useRef, useState } from "react";
import { readSetup, type Stage } from "./setup-model";
import type { DiscardPrompt } from "./use-draft-guard";

// popstate fires after traversal. Return to the editor's entry before asking,
// then allow only the requested traversal through on confirmation.
export function setupHistoryGuard(origin: number, go: (delta: number) => void) {
  let requested: number | undefined;
  let approved: number | undefined;
  return (position: number, prompt: DiscardPrompt | null) => {
    if (!prompt || position === approved) {
      requested = undefined;
      approved = undefined;
      return false;
    }
    if (position === requested) return true;
    if (position !== origin) {
      requested = position;
      go(origin - position);
    } else if (requested !== undefined) {
      const target = requested;
      requested = undefined;
      prompt(() => {
        if (approved !== undefined) return;
        approved = target;
        go(target - origin);
      });
    }
    return true;
  };
}

function position(): number {
  // Wizard pushes also carry an index for browsers without the Navigation API.
  return window.navigation?.currentEntry?.index ?? history.state?.seerSetupIndex ?? 0;
}

export function useSetupHistory(
  initialQuery: URLSearchParams,
  open: boolean,
  restore: (query: URLSearchParams) => void,
) {
  // Keep radio controls synchronous while navigation updates the address bar.
  const [query, setQuery] = useState(() => new URLSearchParams(initialQuery));
  const discardPrompt = useRef<DiscardPrompt>(null);
  const returnPath = useRef<string | null>(null);
  const onRestore = useEffectEvent(restore);
  useEffect(() => {
    const guard = open ? setupHistoryGuard(position(), (delta) => history.go(delta)) : null;
    function onPopState() {
      if (location.pathname !== "/admin/setup") return;
      if (guard?.(position(), discardPrompt.current)) return;
      if (returnPath.current) {
        const { seerSetupBack, seerSetupIndex } = history.state ?? {};
        history.replaceState({ seerSetupBack, seerSetupIndex }, "", returnPath.current);
        returnPath.current = null;
      }
      const params = new URLSearchParams(location.search);
      setQuery(params);
      onRestore(params);
    }
    window.addEventListener("popstate", onPopState);
    return () => window.removeEventListener("popstate", onPopState);
  }, [open]);
  function navigate(
    path: string,
    action: "push" | "replace" | "back" = "replace",
    previous?: Stage,
  ) {
    const last = history.state?.seerSetupBack;
    const id = query.get("app") ?? "";
    const step = readSetup(query).step;
    if (action === "back" && last === `${id}/${previous}`) {
      // Return to our own step and retain choices changed in the preview.
      returnPath.current = path;
      history.back();
      return;
    }
    setQuery(new URL(path, location.href).searchParams);
    const index = history.state?.seerSetupIndex ?? 0;
    if (action === "push") {
      history.pushState({ seerSetupBack: `${id}/${step}`, seerSetupIndex: index + 1 }, "", path);
    } else {
      history.replaceState(
        { seerSetupBack: action === "replace" ? last : null, seerSetupIndex: index },
        "",
        path,
      );
    }
  }
  return { query, navigate, discardPrompt };
}
