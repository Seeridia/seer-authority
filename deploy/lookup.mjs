import { Pool } from "pg";

// The public profile deliberately omits the internal ID. Resolve exactly one
// verified address on the operator's private stdin, never enumerate accounts.
const pool = new Pool({ connectionString: process.env.DATABASE_URL, max: 1,
  connectionTimeoutMillis: 3000, statement_timeout: 5000 });
pool.on("error", () => { process.exitCode = 1; });
try {
  if (process.argv.length !== 2 || process.stdin.isTTY || !process.env.DATABASE_URL) throw new Error();
  let email = "";
  process.stdin.setEncoding("utf8");
  for await (const part of process.stdin) {
    email += part;
    if (email.length > 256) throw new Error();
  }
  email = email.trim().toLowerCase();
  if (!email || /\s/.test(email)) throw new Error();
  const { rows } = await pool.query(
    `SELECT u.id FROM "user" u JOIN access_principal p ON p.user_id = u.id
       WHERE u.email = $1 AND u.email_verified AND u.two_factor_enabled AND NOT p.disabled
         AND EXISTS (SELECT FROM account a WHERE a.user_id = u.id AND a.account_id = u.id
                     AND a.provider_id = 'credential' AND a.password IS NOT NULL)`,
    [email],
  );
  if (rows.length !== 1) throw new Error();
  console.log(rows[0].id);
} catch {
  console.error("Lookup failed. Check the exact verified email, password, TOTP and account state.");
  process.exitCode = 1;
} finally {
  await pool.end();
}
