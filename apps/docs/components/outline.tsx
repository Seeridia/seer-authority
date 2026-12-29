"use client";

import { DocLink } from "./preferences";
import { useEffect, useState } from "react";
import { url, type Lang } from "@/lib/navigation";
import { CopyButton } from "./controls";
import { Asset } from "./asset";

export function Outline({ lang, mobile = false }: { lang: Lang; mobile?: boolean }) {
  const [items, setItems] = useState<{ id: string; text: string }[]>([]);
  const [active, setActive] = useState("");
  const zh = lang === "zh";

  useEffect(() => {
    const main = document.getElementById("main")!;
    let headings: HTMLElement[] = [];
    function track() {
      const line = window.innerHeight + window.scrollY >= document.body.offsetHeight - 2 ? Infinity : 134;
      const selected = headings.findLast(h => h.getBoundingClientRect().top <= line);
      setActive((selected ?? headings[0])?.id ?? "");
    }
    function refresh() {
      headings = Array.from(main.querySelectorAll<HTMLElement>("h2[id], [data-section][id]")).filter(h => !h.closest("[hidden]"));
      setItems(headings.map(h => ({ id: h.id, text: h.dataset.section || h.textContent })));
      track();
    }
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-section"] });
    window.addEventListener("scroll", track, { passive: true });
    return () => { observer.disconnect(); window.removeEventListener("scroll", track); };
  }, []);

  const title = zh ? "本页内容" : "On this page";
  const links = items.map(({ id, text }) => <a key={id} href={"#" + id} aria-current={active === id ? "location" : undefined}>{text}</a>);
  if (mobile) return <details className="mobile-outline"><summary>{title}</summary>{links}<CopyButton page lang={lang}/></details>;
  return <aside className="toc">
    <strong>{title}</strong>{links}
    <hr/><CopyButton page lang={lang}/>
    <DocLink href={url(lang, "troubleshooting")}>{zh ? "排查问题" : "Troubleshooting"}<Asset name="help"/></DocLink>
  </aside>;
}
