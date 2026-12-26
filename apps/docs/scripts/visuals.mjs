import { mkdir, readFile, writeFile } from "node:fs/promises";

// Publish the same static files as the identity center, including both compositions.
const src = new URL("../../../public/visuals/", import.meta.url);
const target = new URL("../public/visuals/", import.meta.url);
await mkdir(target, { recursive: true });
for (const id of "abcdefgh") {
  for (const suffix of ["", "-wide"]) {
    const name = id + suffix + ".svg";
    const svg = await readFile(new URL(name, src), "utf8");
    const size = suffix ? "1440 810" : "734 1056";
    if (!svg.includes('viewBox="0 0 ' + size + '"') || /<(?:image|script|animate|foreignObject)|data:image/i.test(svg))
      throw new Error("Expected a static vector: " + name);
    await writeFile(new URL(name, target), svg);
  }
}
