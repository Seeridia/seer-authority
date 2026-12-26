import { defineConfig } from "@playwright/test";
import { basePath } from "./scripts/base-path.mjs";

const port = process.env.PORT ?? "4360";
const baseURL = "http://127.0.0.1:" + port + basePath + "/";

export default defineConfig({
  testDir: "tests",
  projects: [
    { name: "desktop", use: { viewport: { width: 1440, height: 900 } } },
    { name: "narrow", use: { viewport: { width: 360, height: 800 } } },
  ],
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
