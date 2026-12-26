import { existsSync } from "node:fs";
import { cp, readdir, unlink } from "node:fs/promises";

// Next standalone traces server dependencies, but static assets need to be
// copied alongside the server when there is no separate asset host.
for (const directory of [".next/static", "public"]) {
  if (existsSync(directory))
    await cp(directory, `.next/standalone/${directory}`, { recursive: true });
}

// Next can copy local .env files into its standalone tree. Runtime secrets
// are injected at launch, never included with the artifact or browser lab.
for (const name of await readdir(".next/standalone")) {
  if (/^\.env(?:\.|$)/.test(name)) await unlink(`.next/standalone/${name}`);
}
