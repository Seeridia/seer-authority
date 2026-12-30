import { readFile } from "node:fs/promises";
import { join } from "node:path";

const assets = new Set([
  "book",
  "close",
  "flask",
  "flower",
  "help",
  "info",
  "key",
  "lock",
  "mail",
  "next",
  "plus",
  "user",
]);

export async function frameAsset(name: string) {
  if (!assets.has(name))
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  const bytes = await readFile(join(process.cwd(), "src/app/api/v1/frame/assets", `${name}.svg`));
  return new Response(new Uint8Array(bytes), {
    headers: {
      "content-type": "image/svg+xml",
      "cache-control": "private, no-store",
      "cross-origin-resource-policy": "same-origin",
      "content-security-policy": "default-src 'none'; frame-ancestors 'none'; sandbox",
      "x-content-type-options": "nosniff",
    },
  });
}
