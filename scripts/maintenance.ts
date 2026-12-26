import { Pool } from "pg";
import { connect } from "../src/server/db";
import { maintain } from "../src/server/ops/maintenance";

const connectionString = process.env.DATABASE_URL;
const [mode = "preview", ...extra] = process.argv.slice(2);
if (!connectionString || extra.length || !["preview", "sweep"].includes(mode)) {
  console.error("Expected DATABASE_URL and preview or sweep.");
  process.exitCode = 1;
} else {
  const pool = new Pool({
    connectionString,
    max: 1,
    statement_timeout: 10000,
    connectionTimeoutMillis: 3000,
  });
  pool.on("error", () => {
    process.exitCode = 1;
  });
  try {
    console.log(JSON.stringify(await maintain(connect(pool), mode === "sweep")));
  } catch {
    console.error("Maintenance failed. Review database health and run preview.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
