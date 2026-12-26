import { Pool } from "pg";
import { createAuthority } from "../src/server/authority";
import { mailerFromEnv } from "../src/server/identity/mail";

async function main() {
  const {
    BETTER_AUTH_URL: origin,
    BETTER_AUTH_SECRET: secret,
    DATABASE_URL: connectionString,
  } = process.env;
  if (!origin || !secret || !connectionString || process.argv.length !== 2)
    throw new Error("Missing configuration");
  const mailer = mailerFromEnv(process.env, origin);
  if (!mailer) throw new Error("Missing SMTP configuration");
  const pool = new Pool({
    connectionString,
    max: 2,
    connectionTimeoutMillis: 4000,
    statement_timeout: 5000,
  });
  pool.on("error", () => console.error("Mail worker database connection closed"));
  try {
    const server = createAuthority(pool, { origin, secret, mailer });
    const report = await server.deliverMail();
    console.log(`sent=${report.sent} unknown=${report.unknown}`);
    if (report.unknown) process.exitCode = 2;
  } finally {
    await pool.end();
  }
}
main().catch(() => {
  console.error("Mail worker unavailable. Verify configuration and job status before continuing.");
  process.exitCode = 1;
});
