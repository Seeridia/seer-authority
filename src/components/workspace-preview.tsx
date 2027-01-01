"use client";

import { Menu } from "@base-ui/react/menu";
import { Check, ChevronDown } from "lucide-react";
import { createContext, type ReactNode, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";

// Preview only changes the presentation of a resolved boundary. The resource,
// filters, forms and their original children stay mounted while switching views.
export const PreviewContext = createContext<boolean | null>(null);
const motions = ["Shimmer", "Pulse", "Wave", "Still"] as const;
type Motion = (typeof motions)[number];

function previewUrl(original: boolean) {
  const url = new URL(location.href);
  const query = url.searchParams;
  query.delete("silhouette");
  query.set("skelecho", "");
  // The policy editor owns ?view=default.
  if (query.get("view") === "original") query.delete("view");
  query.delete("skelecho-view");
  if (original) query.set(query.has("view") ? "skelecho-view" : "view", "original");
  return url.pathname + url.search.replace(/([?&])skelecho=(?=&|$)/, "$1skelecho") + url.hash;
}

export function WorkspacePreview({ children }: { children: ReactNode }) {
  const [pinned, pin] = useState<boolean | null>(null);
  const [motion, animate] = useState<Motion>("Shimmer");
  const currentOption = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (process.env.NODE_ENV !== "development") return;
    function read() {
      const query = new URLSearchParams(location.search);
      if (!query.has("skelecho") && !query.has("silhouette")) return pin(null);
      const original =
        query.get("view") === "original" ||
        query.get("skelecho-view") === "original" ||
        (!query.has("skelecho") && query.get("silhouette") === "0");
      if (query.has("silhouette")) history.replaceState(history.state, "", previewUrl(original));
      pin(!original);
      try {
        const saved = localStorage.getItem("seer.skelecho.motion");
        animate(motions.find((item) => item === saved) ?? "Shimmer");
      } catch {
        /* Storage can be blocked. */
      }
    }
    read();
    window.addEventListener("popstate", read);
    return () => window.removeEventListener("popstate", read);
  }, []);
  function select(next: boolean) {
    history.replaceState(history.state, "", previewUrl(!next));
    pin(next);
  }
  function choose(next: Motion) {
    animate(next);
    try {
      localStorage.setItem("seer.skelecho.motion", next);
    } catch {
      /* Keep this tab's selection. */
    }
  }
  return (
    <PreviewContext.Provider value={pinned}>
      {children}
      {pinned !== null &&
        createPortal(
          <fieldset aria-label="骨架屏预览" className="skelecho-preview">
            <style>{`
          .sk-region { --sk-motion: ${motion === "Still" ? "none" : "sk-" + motion.toLowerCase()};
            ${motion === "Shimmer" ? "" : motion === "Wave" ? "--sk-size:100% 220vh;--sk-sheen:linear-gradient(176deg,transparent 34%,color-mix(in srgb,var(--card) 62%,transparent) 50%,transparent 66%);" : "--sk-sheen:none;"}
          }
          .skelecho-preview, .sk-menu {
            color:var(--foreground);border:1px solid var(--border);box-shadow:var(--shadow-menu);
            font:500 13px/1 var(--font-sans);
          }
          .skelecho-preview {
            position:fixed;left:50%;bottom:calc(20px + env(safe-area-inset-bottom, 0px));
            transform:translateX(-50%);width:max-content;max-width:calc(100vw - 24px);
            box-sizing:border-box;margin:0;z-index:1000;display:flex;align-items:center;
            border-radius:9999px;padding:4px;background:var(--muted);
          }
          .skelecho-preview button,.sk-menu [role=menuitemradio] {
            height:34px;padding-inline:clamp(7px,2.4vw,14px);display:flex;
            align-items:center;justify-content:space-between;cursor:pointer;border-radius:9999px;
          }
          .skelecho-preview button[aria-pressed=true] {background:var(--card);box-shadow:var(--shadow-subtle)}
          .skelecho-preview button[aria-haspopup] {width:clamp(90px,26vw,110px)}
          .skelecho-preview [aria-expanded=true] svg {transform:rotate(180deg)}
          .skelecho-preview i {height:16px;width:1px;margin-inline:3px;background:var(--border)}
          .sk-menu {background:var(--popover);padding:5px;width:144px;border-radius:16px;max-height:var(--available-height);overflow:auto}
          .sk-menu [role=menuitemradio] {border-radius:10px}
          .sk-menu [data-highlighted],.skelecho-preview button:hover {background:var(--accent)}
          .sk-menu [role=menuitemradio]:focus-visible,.skelecho-preview button:focus-visible {outline:2px solid var(--ring);outline-offset:-2px}
        `}</style>
            <button type="button" aria-pressed={!pinned} onClick={() => select(false)}>
              Original
            </button>
            <button type="button" aria-pressed={pinned} onClick={() => select(true)}>
              SkelEcho
            </button>
            <i aria-hidden="true" />
            <Menu.Root
              modal={false}
              onOpenChangeComplete={(open) => {
                if (open) currentOption.current?.focus({ preventScroll: true });
              }}
            >
              <Menu.Trigger>
                {motion}
                <ChevronDown size={14} />
              </Menu.Trigger>
              <Menu.Portal>
                <Menu.Positioner side="top" align="end" sideOffset={8} className="z-[1001]">
                  <Menu.Popup className="sk-menu" aria-label="动画效果">
                    <Menu.RadioGroup value={motion} onValueChange={choose}>
                      {motions.map((item) => (
                        <Menu.RadioItem
                          key={item}
                          value={item}
                          closeOnClick
                          ref={item === motion ? currentOption : undefined}
                        >
                          {item}
                          <Menu.RadioItemIndicator>
                            <Check size={14} />
                          </Menu.RadioItemIndicator>
                        </Menu.RadioItem>
                      ))}
                    </Menu.RadioGroup>
                  </Menu.Popup>
                </Menu.Positioner>
              </Menu.Portal>
            </Menu.Root>
          </fieldset>,
          document.body,
        )}
    </PreviewContext.Provider>
  );
}
