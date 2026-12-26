import { lstatSync } from "node:fs";
import { rm } from "node:fs/promises";

// Finder can create .DS_Store between Next's directory scan and rmdir. Clear
// only generated outputs with retries. Preserve dev, build cache and symlinks.
if (process.platform === "darwin" && lstatSync(".next", { throwIfNoEntry: false })?.isDirectory()) {
  for (const path of [".next/standalone", ".next/server", ".next/static"]) {
    if (lstatSync(path, { throwIfNoEntry: false })?.isDirectory())
      await rm(path, { recursive: true, force: true, maxRetries: 4, retryDelay: 85 });
  }
}
