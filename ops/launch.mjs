import { existsSync, readFileSync } from "node:fs";
import { execve } from "node:process";

const jobs = new Map([
  ["db:migrate", ["migrate", "scripts/migrate.ts"]],
  ["mail:drain", ["mail", "scripts/mail-drain.ts"]],
  ["mail:verify", ["mail", "deploy/verify-smtp.mjs"]],
  ["bootstrap:lookup", ["operator", "deploy/lookup.mjs"]],
  ["bootstrap:admin", ["operator", "scripts/bootstrap.ts"]],
  ["client:credentials", ["operator", "scripts/credentials.ts"]],
  ["ops:keys", ["keys", "scripts/keys.ts"]],
  ["ops:maintain", ["operator", "scripts/maintenance.ts"]],
]);

function mount(name, optional = false) {
  const file = `/run/secrets/${name}`;
  if (optional && !existsSync(file)) return;
  const value = readFileSync(file, "utf8").replace(/\r?\n$/, "");
  if (!value || /[\0\r\n]/.test(value)) throw new Error();
  process.env[name] = value;
}

function mountConnections() {
  const file = "/run/secrets/SEER_CONNECTIONS";
  if (existsSync(file))
    process.env.SEER_CONNECTIONS = JSON.stringify(JSON.parse(readFileSync(file, "utf8")));
  const entries = JSON.parse(process.env.SEER_CONNECTIONS ?? "[]");
  if (!Array.isArray(entries)) throw new Error();
  const prefixes = new Set(["GITHUB", "GOOGLE"]);
  for (const entry of entries) {
    const prefix = entry?.credentials;
    if (typeof prefix === "string" && /^[A-Z][A-Z0-9_]{0,63}$/.test(prefix)) prefixes.add(prefix);
  }
  for (const prefix of prefixes) {
    mount(prefix + "_CLIENT_ID", true);
    mount(prefix + "_CLIENT_SECRET", true);
  }
}

try {
  const [job, ...args] = process.argv.slice(2);
  if (!process.getuid() || (job !== "web" && !jobs.has(job))) throw new Error();
  const [role, script] = job === "web" ? ["web", "server.js"] : jobs.get(job);
  const env = process.env;
  mount("DATABASE_URL");
  if (new URL(env.DATABASE_URL).username !== "seer_" + role) throw new Error();
  if (["web", "bootstrap:admin", "ops:keys", "mail:drain"].includes(job))
    mount("BETTER_AUTH_SECRET");
  if (role === "web" || role === "mail") {
    mount("SEER_SMTP_USER", true);
    mount("SEER_SMTP_PASSWORD", true);
    if (role === "mail" || env.SEER_SMTP_HOST || env.SEER_SMTP_PORT || env.SEER_SMTP_USER || env.SEER_SMTP_PASSWORD) {
      if (!env.SEER_SMTP_HOST || !env.SEER_SMTP_USER || !env.SEER_SMTP_PASSWORD) throw new Error();
    }
  }
  let command;
  if (job === "web") {
    mountConnections();
    mount("SEER_PRIVATE_INGRESS_KEY");
    mount("SEER_SERVICE_INGRESS_KEY");
    const keys = [env.BETTER_AUTH_SECRET, env.SEER_PRIVATE_INGRESS_KEY, env.SEER_SERVICE_INGRESS_KEY];
    if (new Set(keys).size !== 3 || keys.some((s) => s.length < 32)) throw new Error();
    if (!env.SEER_SERVICE_ORIGIN || !env.BETTER_AUTH_URL || args.length) throw new Error();
    // Only the TLS gateway shares this network namespace.
    env.HOSTNAME = "127.0.0.1";
    env.PORT = "3000";
    env.SEER_TRUST_CLIENT_IP = "true";
    command = [script];
  } else if (job === "ops:keys" && args.length === 1 && args[0] === "ensure") {
    command = ["--import", "tsx", "deploy/ensure-keys.mjs"];
  } else {
    command = ["--import", "tsx", script, ...args];
  }
  execve(process.execPath, [process.execPath, ...command], env);
} catch {
  console.error("Release command or mounted configuration invalid");
  process.exitCode = 1;
}
