import type { Lang } from "@/lib/navigation";
import { CopyButton } from "./controls";

export function Code({ lang, title, children, wrap }: { lang: Lang; title: string; children: string; wrap?: boolean }) {
  return <figure className="code">
    <figcaption>{title}<CopyButton lang={lang}/></figcaption>
    <pre tabIndex={0} className={wrap ? "wrap" : undefined}><code>{children}</code></pre>
  </figure>;
}
