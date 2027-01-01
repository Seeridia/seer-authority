"use client";

import { DocLink } from "./preferences";
import { useEffect, useState } from "react";
import { url, type Lang } from "@/lib/navigation";
import { CopyButton } from "./controls";
import { Asset } from "./asset";
import { sectionSelector, currentSection } from "./position";

export function Outline({ lang, mobile = false }: { lang: Lang; mobile?: boolean }) {
  const [items, setItems] = useState<{ id: string; text: string }[]>([]);
  const [active, setActive] = useState("");
  const zh = lang === "zh";

  useEffect(() => {
    const main = document.getElementById("main");
    if (!main) return;
    let headings: HTMLElement[] = [];
    function track() {
      const atEnd = window.innerHeight + window.scrollY >= document.body.offsetHeight - 2;
      const selected = atEnd ? headings.at(-1) : currentSection(headings);
      setActive((selected ?? headings[0])?.id ?? "");
    }
    const refresh = () => {
      headings = Array.from(main.querySelectorAll<HTMLElement>(sectionSelector)).filter(h => !h.closest("[hidden]"));
      setItems(headings.map(h => ({ id: h.id, text: h.dataset.section || h.textContent })));
      track();
    };
    refresh();
    const observer = new MutationObserver(refresh);
    observer.observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ["hidden", "data-section"] });
    window.addEventListener("scroll", track, { passive: true });
    window.addEventListener("resize", track);
    return () => {
      observer.disconnect();
      window.removeEventListener("scroll", track);
      window.removeEventListener("resize", track);
    };
  }, []);

  useEffect(() => {
    if (mobile || !active) return;
    const toc = document.querySelector<HTMLElement>(".toc");
    const link = toc?.querySelector<HTMLElement>("a[aria-current]");
    if (!link || !toc) return;
    if (link.offsetTop < toc.scrollTop || link.offsetTop + link.offsetHeight > toc.scrollTop + toc.clientHeight) {
      toc.scrollTop = link.offsetTop - toc.clientHeight / 2;
    }
  }, [active, mobile]);

  useEffect(() => {
    if (mobile) return;
    const rail = document.querySelector<HTMLElement>(".rail");
    const page = rail?.querySelector<HTMLElement>("a[aria-current]");
    if (rail && page && page.offsetTop + page.offsetHeight > rail.clientHeight)
      rail.scrollTop = page.offsetTop - rail.clientHeight / 2;
  }, [mobile]);

  const title = zh ? "本页内容" : "On this page";
  const links = items.map(({ id, text }) => <a key={id} href={"#" + id} aria-current={active === id ? "location" : undefined}>{text}</a>);
  if (mobile) return <details className="mobile-outline"><summary>{title}</summary>{links}<CopyButton page lang={lang}/></details>;
  return <aside className="toc">
    <strong>{title}</strong>{links}
    <hr/><CopyButton page lang={lang}/>
    <DocLink href={url(lang, "troubleshooting")}>{zh ? "排查问题" : "Troubleshooting"}<Asset name="help"/></DocLink>
  </aside>;
}
