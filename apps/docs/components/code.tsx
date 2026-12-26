import { Fragment } from "react";
import type { Lang } from "@/lib/navigation";
import { CopyButton } from "./controls";

export function Code({ lang, title, children, mobileTitle, compact = false, id, section }: {
  lang: Lang; title: string; children: string; mobileTitle?: string; compact?: boolean; id?: string; section?: string;
}) {
  return <figure id={id} data-section={section} className={compact ? "code compact" : "code"}>
    <figcaption>{mobileTitle ? <><span className="wide">{title}</span><span className="narrow">{mobileTitle}</span></> : title}<CopyButton lang={lang} icon={compact ? "copy" : "code-copy"}/></figcaption>
    <pre tabIndex={0}><code>{children.split("\n").map((line, i) =>
      <Fragment key={i}>{i > 0 && "\n"}<span className={/^(import|from) /.test(line) ? "line import" : /^(export|const) /.test(line) ? "line declaration" : "line"}>{line}</span></Fragment>
    )}</code></pre>
  </figure>;
}
