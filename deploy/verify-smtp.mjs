import { verifySmtp } from "../src/server/identity/mail.ts";

try {
  if (process.argv.length !== 2 || !(await verifySmtp(process.env, process.env.BETTER_AUTH_URL)))
    throw new Error();
  console.log("SMTP TLS and authentication verified. No message sent.");
} catch {
  console.error("SMTP verification failed. Check implicit TLS, hostname, port and credentials.");
  process.exitCode = 1;
}
