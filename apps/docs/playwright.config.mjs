import { defineConfig } from "@playwright/test";
import { basePath } from "./scripts/base-path.mjs";

const port = process.env.PORT ?? "4360";
const baseURL = "http://127.0.0.1:" + port + basePath + "/";

export default defineConfig({
  testDir: "tests",
  workers: 1,
  timeout: 60_000,
  use: {
    baseURL,
    actionTimeout: 8_000,
    channel: process.env.PLAYWRIGHT_CHANNEL,
    permissions: ["clipboard-read", "clipboard-write"],
  },
  webServer: {
    command: "node scripts/preview.mjs",
    url: baseURL,
    env: { PORT: port },
  },
});
