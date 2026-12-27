import { readFileSync, writeFileSync } from "node:fs";
import { openApi } from "../src/server/management/openapi";

const path = "docs/contracts/management.openapi.json";
const text = JSON.stringify(openApi(), null, 2) + "\n";
if (process.argv.includes("--write")) writeFileSync(path, text);
else if (readFileSync(path, "utf8") !== text)
  throw new Error("Run npm run management:contract -- --write to refresh the management contract.");
