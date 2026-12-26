import { drizzle } from "drizzle-orm/node-postgres";
import type { Pool } from "pg";
import * as authSchema from "./auth-schema";

export function connect(pool: Pool) {
  return drizzle({ client: pool, schema: authSchema });
}
// A transaction and a pooled Drizzle database expose the same query API.
// Do not let an adapter reach for the pool while a transaction is in scope.
export type Database = Omit<ReturnType<typeof connect>, "$client">;
