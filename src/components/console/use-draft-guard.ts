"use client";

import { useEffect } from "react";

export type DiscardPrompt = (discard: () => void) => void;

// beforeunload covers document changes and refreshes. Same-document navigation
// must go through the form's discard prompt before replacing its contents.
export function useDraftGuard(changed: boolean) {
  useEffect(() => {
    if (!changed) return;
    function warn(event: BeforeUnloadEvent) {
      event.preventDefault();
      event.returnValue = true;
    }
    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [changed]);
}
