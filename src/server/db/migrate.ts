import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";

export async function migrateDatabase(pool: Pool, migrationsFolder = "./drizzle") {
  await migrate(drizzle({ client: pool }), { migrationsFolder });
}
