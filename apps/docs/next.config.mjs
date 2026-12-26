import { createMDX } from "fumadocs-mdx/next";
import { basePath } from "./scripts/base-path.mjs";

export default createMDX()({
  output: "export",
  trailingSlash: true,
  basePath,
  env: { NEXT_PUBLIC_BASE_PATH: basePath },
  turbopack: { root: import.meta.dirname },
  devIndicators: false,
  agentRules: false,
  experimental: { agentUpgrade: false },
});
