import { loader } from "fumadocs-core/source";
import { defineDocs } from "fumadocs-mdx/macro";
import { slugs, type Lang } from "./navigation";
import { operations, operationMeta } from "./management";

const docs = defineDocs({ dir: "content", docs: { async: false } });
const source = loader(docs.toFumadocsSource(), { baseUrl: "/" });
export const paths = [...slugs.filter(slug => slug !== "management/api"), ...operations.keys()];

export function readPage(lang: Lang, slug: string) {
  const operation = operations.get(slug);
  if (operation) return { ...operationMeta(lang, operation), operation };
  const page = source.getPage([lang, ...slug.split("/")]);
  if (!page) throw new Error(`Missing document: ${lang}/${slug}`);
  return { ...page.data, operation: undefined };
}
