import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";
import { type Lang } from "./navigation";

const docs = defineDocs({ dir: "content", docs: { async: false } });
const source = loader(docs.toFumadocsSource(), { baseUrl: "/" });

export function readPage(lang: Lang, slug: string) {
  const page = source.getPage([lang, slug]);
  if (!page) throw new Error(`Missing document: ${lang}/${slug}`);
  return page.data;
}
