import { defineConfig } from "drizzle-kit";

export default defineConfig({
  schema: ["./src/server/db/auth-schema.ts", "./src/server/db/schema.ts"],
  dialect: "postgresql",
  out: "./drizzle",
  strict: true,
});
