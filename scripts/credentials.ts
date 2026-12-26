import { Pool } from "pg";
import { deliverCredentials } from "../src/server/admin/delivery";
import { connect } from "../src/server/db";

const [mode, id, path] = process.argv.slice(2);
const connectionString = process.env.DATABASE_URL;
if (
  !connectionString ||
  !id ||
  !path ||
  (mode !== "issue" && mode !== "reconcile" && mode !== "abandon")
) {
  console.error(
    "Expected DATABASE_URL and issue|reconcile|abandon <operation UUID> <absolute private file>",
  );
  process.exitCode = 1;
} else {
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 3000,
    statement_timeout: 10000,
  });
  pool.on("error", () => {
    process.exitCode = 1;
  });
  try {
    console.log(await deliverCredentials(connect(pool), id, path, mode));
  } catch {
    console.error("Delivery not confirmed. Review the operation. Do not generate another pair.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
