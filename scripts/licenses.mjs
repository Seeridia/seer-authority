// Run after npm ci --ignore-scripts. Only the selected project's lockfile and
// installed license files are inputs. No registry lookups or lifecycle hooks.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dirname, "..");
const target = process.argv[2];
if (target !== "images" && target !== "docs") throw new Error("Expected images or docs");
const docs = target === "docs";
const project = docs ? join(root, "apps/docs") : root;
const output = join(project, docs ? "out/licenses" : "licenses");
const read = (file) => readFileSync(file, "utf8");
const { packages } = JSON.parse(read(join(project, "package-lock.json")));
const sections = [
  "Installed packages, including build tools. Only a subset is shipped in each artifact.",
  "License identifiers come from the lockfile. Texts below are from the installed packages.",
];
if (!docs)
  sections.push("=== shadcn/ui ===", read(join(root, "src/components/ui/SHADCN-LICENSE.md")));

const licenseFile =
  /^(?:licen[cs]es?|notice|copying|copyright|third[-_ ]?party[-_ ]?(?:notices|licenses))(?:[-.](?:txt|md|markdown|rst|mit|apache|bsd|isc|ofl|2\.0))*$/i;
function texts(directory, recursive = false) {
  const results = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const file = join(directory, entry.name);
    if (recursive && entry.isDirectory()) results.push(...texts(file, true));
    if (entry.isFile() && licenseFile.test(entry.name)) results.push(file);
  }
  return results;
}

for (const name of Object.keys(packages[""].dependencies)) {
  if (!existsSync(join(project, "node_modules", name, "package.json"))) {
    throw new Error(`Missing installed dependency: ${name}`);
  }
}
for (const key of Object.keys(packages).sort()) {
  if (!key.startsWith("node_modules/")) continue;
  const directory = join(project, key);
  const manifest = join(directory, "package.json");
  if (!existsSync(manifest)) continue; // Platform-specific optional dependencies.
  const { name, version } = JSON.parse(read(manifest));
  const locked = packages[key];
  if (version !== locked.version) throw new Error(`Lockfile mismatch: ${key}`);
  const files = texts(directory);
  if (name === "next") files.push(...texts(join(directory, "dist/compiled"), true));
  const notices = files
    .sort()
    .map((file) => `--- ${file.slice(directory.length + 1)} ---\n${read(file)}`);
  if (name === "pgpass" || name === "pg-types" || name.startsWith("@img/sharp-libvips-")) {
    const license = read(join(directory, "README.md")).match(/^## Licens(?:e|ing)\s+[\s\S]+/im);
    if (license) notices.push(license[0]);
  }
  if (
    name.startsWith("@fontsource-variable/") &&
    !notices.some(
      (text) =>
        text.includes("Copyright") &&
        text.includes("SIL OPEN FONT LICENSE") &&
        text.includes("DISCLAIMER"),
    )
  ) {
    throw new Error(`Missing font license: ${name}`);
  }
  if (!notices.length) {
    if (locked.license === "Apache-2.0") notices.push("See LICENSE (Apache License 2.0).");
    else if (name === "client-only")
      notices.push("See react in this inventory for the React project MIT notice.");
    else if (name.startsWith("@esbuild/"))
      notices.push("See esbuild in this inventory for the esbuild MIT notice.");
    else if (name.startsWith("@biomejs/cli-"))
      notices.push("See @biomejs/biome in this inventory for the project notices.");
    else if (name.startsWith("@tailwindcss/oxide-"))
      notices.push("See @tailwindcss/oxide in this inventory for the project notice.");
    else notices.push("No separate license file supplied at the package root.");
  }
  sections.push(
    `=== ${name}@${version} | ${locked.license ?? "unspecified"} ===\n${notices.join("\n")}`,
  );
}

mkdirSync(output, { recursive: true });
for (const file of ["LICENSE", "NOTICE"]) copyFileSync(join(root, file), join(output, file));
writeFileSync(join(output, "THIRD-PARTY.txt"), `${sections.join("\n\n")}\n`);
