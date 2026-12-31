import { drizzle } from "drizzle-orm/node-postgres";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import type { Pool } from "pg";

export async function migrateDatabase(pool: Pool, migrationsFolder = "./drizzle") {
  await migrate(drizzle({ client: pool }), { migrationsFolder });
}

// Drizzle wraps PostgreSQL errors with a query and its parameters. Expose
// only the specific count-only diagnostic from the upgrade preflight.
export function migrationFailure(error: unknown) {
  const cause = error instanceof Error && error.cause instanceof Error ? error.cause : error;
  if (
    cause instanceof Error &&
    "code" in cause &&
    cause.code === "P0016" &&
    /^0016 bindings=\d+ duplicates=\d+ invalid=\d+ placeholders=\d+ ref=[a-f0-9-]{36}$/.test(
      cause.message,
    )
  )
    return "Migration blocked. " + cause.message;
  return "Migration failed. Check database access and the migration history.";
}
