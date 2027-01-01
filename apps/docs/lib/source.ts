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

// Localized MDX headings retain their published slugs. Headings supplied by
// interactive examples already share the same IDs in both languages.
export function translatedHeadings(lang: Lang, path: string) {
  if (!path || operations.has(path)) return {};
  const from = readPage(lang, path);
  const to = readPage(lang === "zh" ? "en" : "zh", path);
  if (from.operation || to.operation) return {};
  const headings = from.structuredData.headings;
  const translated = to.structuredData.headings;
  if (headings.length !== translated.length) throw Error("Unpaired document headings in " + path);
  return Object.fromEntries(headings.map(({ id }, i) => [id, translated[i].id]));
}
