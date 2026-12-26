import { randomBytes } from "node:crypto";
import { betterAuth } from "better-auth";
import { identityPlugins } from "../src/server/identity/plugins";

// Only the CLI imports this schema descriptor. It has no database or network listener.
export const auth = betterAuth({
  baseURL: "https://schema.example.test",
  secret: randomBytes(32).toString("hex"),
  plugins: identityPlugins("https://schema.example.test/api/auth", {}),
});
