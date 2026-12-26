import type { Lang } from "@/lib/navigation";
import { CopyButton } from "./controls";

export function Code({ lang, title, children }: { lang: Lang; title: string; children: string }) {
  return <figure className="code">
    <figcaption>{title}<CopyButton lang={lang}/></figcaption>
    <pre tabIndex={0}><code>{children}</code></pre>
  </figure>;
}
