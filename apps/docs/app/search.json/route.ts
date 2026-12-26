import { languages, slugs, type SearchItem } from "@/lib/navigation";
import { frontends, backends, matrix, backend, frontend, install, pythonInstall } from "@/lib/examples";
import { readPage } from "@/lib/source";

export const dynamic = "force-static";

export function GET() {
  const entries: SearchItem[] = [];
  for (const lang of languages) {
    for (const slug of slugs) {
      const { title, description, structuredData } = readPage(lang, slug);
      if (slug === "quickstarts") {
        for (const pair of matrix) {
          const { front, back, status } = pair;
          const heading = frontends[front] + " + " + backends[back];
          // Index identifiers from the snippets, including optional account mapping.
          const source = status === "protocol" ? "" : [
            frontend(front, lang, back), ...backend(back, back !== "fastapi", true),
          ].map(([, snippet]) => snippet).join(" ");
          const identifiers = source.match(/@seeridia\/[\w/-]+|\b(?:SEER_\w+|SITE_DB_PATH|[A-Za-z]+[A-Z][a-zA-Z]+)\b/g);
          const packages = status === "protocol" ? "" : install(pair, "npm", true);
          const body = [front, back, ...new Set(identifiers ?? []), packages, back === "fastapi" ? "PyPI " + pythonInstall : ""].join(" ");
          entries.push({ lang, slug, title, heading, body, id: "selected-guide",
            query: "?" + new URLSearchParams({ frontend: front, backend: back }) });
        }
      }
      for (const { id, content } of [{ id: "", content: "" }, ...structuredData.headings]) {
        const text = structuredData.contents
          .filter((part) => (part.heading ?? "") === id)
          .map((part) => part.content);
        if (!id && description) text.unshift(description);
        entries.push({ lang, slug, title, id, heading: content, body: text.join(" ") });
      }
    }
  }
  return Response.json(entries);
}
