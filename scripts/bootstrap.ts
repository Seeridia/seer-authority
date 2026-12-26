import { Pool } from "pg";
import { connect } from "../src/server/db";
import { bootstrapAdmin } from "../src/server/identity/bootstrap";

// Never inherit a service process's telemetry opt-in for offline operations.
process.env.BETTER_AUTH_TELEMETRY = "false";

// Only a pipe or redirected input, never an echoed terminal or an argument.
async function readProof(): Promise<unknown> {
  if (process.stdin.isTTY) return;
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of process.stdin) {
    size += chunk.length;
    if (size > 4096) return;
    chunks.push(chunk);
  }
  try {
    return JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)));
  } catch {
    return;
  }
}

async function main() {
  const [action, ...extra] = process.argv.slice(2);
  const {
    SEER_BOOTSTRAP_FILE: file,
    SEER_BOOTSTRAP_USER_ID: userId,
    DATABASE_URL: connectionString,
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: secret,
  } = process.env;
  if (
    extra.length ||
    (action !== "issue" && action !== "complete") ||
    !file ||
    !userId ||
    !connectionString ||
    !origin ||
    !secret
  )
    return "denied";

  const proof = action === "complete" ? await readProof() : undefined;
  if (action === "complete" && !proof) return "denied";
  const pool = new Pool({
    connectionString,
    max: 1,
    connectionTimeoutMillis: 5000,
    statement_timeout: 10_000,
  });
  pool.on("error", () => {
    process.exitCode = 1;
  });
  try {
    return await bootstrapAdmin(connect(pool), { origin, secret }, { action, userId, file, proof });
  } finally {
    await pool.end();
  }
}

const outcome = await main().catch(() => "unavailable" as const);
console.error(`bootstrap: ${outcome}`);
if (outcome === "denied") process.exitCode = 2;
if (outcome === "unavailable") process.exitCode = 1;
if (outcome === "cleanup-required") process.exitCode = 3;
