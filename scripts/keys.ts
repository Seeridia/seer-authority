import { Pool } from "pg";
import { connect } from "../src/server/db";
import { manageKeys, rolloverModes } from "../src/server/ops/keys";

const {
  BETTER_AUTH_URL: origin,
  BETTER_AUTH_SECRET: secret,
  DATABASE_URL: connectionString,
} = process.env;
const [input, expected, ...extra] = process.argv.slice(2);
const mode = rolloverModes.find((m) => m === input);
if (
  !mode ||
  !origin ||
  !secret ||
  !connectionString ||
  extra.length ||
  (["status", "init"].includes(mode) ? !!expected : !expected)
) {
  console.error(
    "Expected configured database, issuer and secret. Use status, init, stage <active-kid>, republish|activate <next-kid> or retire <previous-kid>.",
  );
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
    console.log(
      JSON.stringify(await manageKeys(connect(pool), { origin, secret }, mode, expected)),
    );
  } catch {
    console.error("Key operation unconfirmed. Check status and JWKS before continuing.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
