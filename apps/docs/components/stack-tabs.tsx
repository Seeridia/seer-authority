"use client";

import { backends, frontends, matrix } from "@/lib/examples";
import { type Lang, url } from "@/lib/navigation";
import { pairId, selectedPair } from "@/lib/reading";
import { DocLink, useVersion } from "./preferences";

export function StackTabs({ lang, matrixLink = false }: { lang: Lang; matrixLink?: boolean }) {
  const { filters, change } = useVersion();
  const selected = selectedPair(filters);
  const simple =
    selected && ["express", "fastapi"].includes(selected.back) && selected.status !== "protocol";
  const front = selected?.front === "vue" ? "vue" : "react";
  const pairs = ["express", "fastapi"].flatMap((back) =>
    matrix.filter((pair) => pair.front === front && pair.back === back),
  );
  if (selected && !pairs.includes(selected)) pairs.push(selected);
  return (
    <fieldset
      className="tabs stack-tabs"
      aria-label={lang === "zh" ? "框架组合" : "Framework pair"}
    >
      {pairs.map((pair) => (
        <button
          type="button"
          key={pairId(pair)}
          aria-pressed={selected === pair}
          onClick={() => change({ frontend: "", backend: "", status: "", pair: pairId(pair) })}
        >
          <span className={matrixLink && simple ? "wide" : undefined}>
            {frontends[pair.front]} +{" "}
          </span>
          {backends[pair.back].split(" ")[0]}
        </button>
      ))}
      <DocLink
        className={matrixLink && simple ? "matrix-link" : undefined}
        href={matrixLink ? "#matrix" : url(lang, "frameworks")}
      >
        {lang === "zh" ? "其他框架" : "Other stacks"}
      </DocLink>
    </fieldset>
  );
}

export function EmbeddedNotice({ lang }: { lang: Lang }) {
  const { release, select } = useVersion();
  const zh = lang === "zh";
  return (
    <div className="notice version-notice" role="status">
      <span>
        {zh
          ? `SDK ${release} 仅支持整页和弹窗登录。同页登录需要前后端 SDK 0.2.0 起的版本和 Authority v0.2.0 或更高版本。`
          : `SDK ${release} supports redirect and popup only. Embedded sign-in requires SDK 0.2.0 or later on both sides and Authority v0.2.0 or later.`}
      </span>
      <button type="button" className="inline" onClick={() => select("0.2.0")}>
        {zh ? "查看 SDK 0.2.0 文档" : "View SDK 0.2.0 docs"}
      </button>
    </div>
  );
}
