import { Pool } from "pg";
import { migrateDatabase } from "../src/server/db/migrate";

const url = process.env.DATABASE_URL;
if (!url) throw new Error("Set DATABASE_URL to an isolated development database first");
const pool = new Pool({ connectionString: url, max: 1, connectionTimeoutMillis: 5000 });
try {
  await migrateDatabase(pool);
  console.log("Migrations applied.");
} catch {
  console.error("Migration failed. Check database access and the migration history.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
