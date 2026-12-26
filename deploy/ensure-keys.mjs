import { Pool } from "pg";
import { connect } from "../src/server/db/index.ts";
import { manageKeys } from "../src/server/ops/keys.ts";

const { DATABASE_URL: connectionString, BETTER_AUTH_URL: origin, BETTER_AUTH_SECRET: secret } = process.env;
const pool = new Pool({ connectionString, max: 1, connectionTimeoutMillis: 5000, statement_timeout: 10000 });
pool.on("error", () => { process.exitCode = 1; });
try {
  if (!connectionString || !origin || !secret) throw new Error();
  const db = connect(pool);
  const settings = { origin, secret };
  const state = await manageKeys(db, settings, "status");
  if (state.phase === "empty") {
    // A lost keyring on a previously initialized instance requires recovery.
    const prior = await pool.query("SELECT action FROM audit_event WHERE action LIKE 'signing.%' LIMIT 1");
    if (prior.rowCount) throw new Error();
    await manageKeys(db, settings, "init");
    console.log("Initialized signing key.");
  } else {
    console.log("Found existing signing key.");
  }
} catch {
  console.error("Signing state unavailable. Check the keyring, audit history and restoration point.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
