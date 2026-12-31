import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { verifySmtp } from "../src/server/identity/mail";
import { validAuthorization } from "../src/server/identity/providers";
import { providerConfigs, providerSettings } from "../src/server/identity/providers/config";
import { digest } from "../src/server/provider/request";

const keys = new Set([
  "SEER_SMTP_USER",
  "SEER_SMTP_PASSWORD",
  "FEISHU_SMTP_USER",
  "FEISHU_SMTP_PASSWORD",
]);
function readProviders(skipSmtp: boolean) {
  const env = { ...process.env };
  if (skipSmtp || !env.SEER_PROVIDER_REFS) return env;
  // The optional helper only resolves SMTP. Do not pass Web, OAuth, or DB
  // credentials and auth proofs into its process environment.
  const helper = Object.fromEntries(
    Object.entries(process.env).filter(
      ([name]) =>
        !/_CLIENT_(ID|SECRET)$/.test(name) &&
        /^(PATH|HOME|USER|SHELL|TMPDIR|LANG|LOGNAME|XDG_[A-Z_]+|OP_[A-Za-z0-9_]+)$/.test(name),
    ),
  );
  const lines = readFileSync(env.SEER_PROVIDER_REFS, "utf8").trim().split(/\r?\n/);
  for (const line of lines) {
    if (!line || line.startsWith("#")) continue;
    const [name, ref, ...extra] = line.split("=");
    if (
      !name ||
      !keys.has(name) ||
      !ref ||
      !/^op:\/\/[\w-]+\/[\w-]+\/[\w-]+$/.test(ref) ||
      extra.length
    )
      throw new Error();
    const value = execFileSync(process.env.SEER_OP_COMMAND || "op", ["read", ref, "--no-newline"], {
      timeout: 20000,
      env: { ...helper, NODE_ENV: process.env.NODE_ENV ?? "production" },
      stdio: ["ignore", "pipe", "ignore"],
      encoding: "utf8",
    });
    if (!value || /[\r\n\0]/.test(value)) throw new Error();
    env[name] = value;
  }
  return env;
}
async function verifyConnections(env: NodeJS.ProcessEnv, origin: string, scope?: string) {
  const { connections } = providerSettings(env, origin);
  const configs = providerConfigs(env);
  const selected =
    scope && scope !== "connections"
      ? connections.filter((entry) => entry.id === scope)
      : connections.filter((entry) => entry.status !== "reserved");
  if (scope && !selected.length) throw new Error();
  for (const connection of selected) {
    const prefix = configs.find((entry) => entry.id === connection.id)?.credentials;
    if (!prefix || connection.status !== "ready" || !connection.provider) throw new Error();
    const clientId = env[`${prefix}_CLIENT_ID`]?.trim();
    const clientSecret = env[`${prefix}_CLIENT_SECRET`]?.trim();
    const challenge = () => randomBytes(32).toString("base64url");
    const state = challenge();
    const verifier = challenge();
    const nonce = challenge();
    const url = await connection.provider.authorize(state, verifier, nonce);
    if (
      !validAuthorization(connection, url) ||
      url.searchParams.get("client_id") !== clientId ||
      url.searchParams.get("state") !== state ||
      url.searchParams.get("code_challenge_method") !== "S256" ||
      url.searchParams.get("code_challenge") !== digest(verifier) ||
      url.searchParams.get("redirect_uri") !== `${origin}/api/v1/identity/${connection.id}/callback`
    )
      throw new Error();
    if (connection.adapter !== "github") {
      if (url.searchParams.get("nonce") !== nonce) throw new Error();
      console.log(`PASS ${connection.id} OIDC authorization URL. No credentials exchanged.`);
      continue;
    }
    const auth = Buffer.from(`${clientId}:${clientSecret}`).toString("base64");
    const response = await fetch("https://api.github.com/rate_limit", {
      redirect: "error",
      cache: "no-store",
      signal: AbortSignal.timeout(10000),
      headers: {
        authorization: `Basic ${auth}`,
        "user-agent": "seer-authority",
        accept: "application/vnd.github+json",
      },
    });
    await response.body?.cancel();
    const quota = Number(response.headers.get("x-ratelimit-limit"));
    if (!response.ok || !Number.isFinite(quota) || quota < 5000) throw new Error();
    console.log(
      "PASS GitHub OAuth application authentication and callback configuration. No user authorized.",
    );
  }
}

try {
  const [command, scope, ...extra] = process.argv.slice(2);
  if (extra.length || (scope && command !== "verify")) throw new Error();
  const env = readProviders(!!scope && scope !== "smtp");
  if (command === "verify") {
    if (!env.BETTER_AUTH_URL) throw new Error();
    if (!scope || scope === "smtp") {
      if (!(await verifySmtp(env, env.BETTER_AUTH_URL))) throw new Error();
      console.log("PASS SMTP TLS and authentication. No message sent.");
    }
    if (scope !== "smtp") await verifyConnections(env, env.BETTER_AUTH_URL, scope);
  } else if (command === "start" || command === "drain") {
    const drain = command === "drain";
    if (drain) {
      delete env.SEER_CONNECTIONS;
      for (const name of Object.keys(env)) if (/_CLIENT_(ID|SECRET)$/.test(name)) delete env[name];
    } else {
      providerConfigs(env);
    }
    const child = spawn(
      process.execPath,
      drain ? ["--import", "tsx", "scripts/mail-drain.ts"] : [".next/standalone/server.js"],
      {
        env: { ...env, HOSTNAME: "127.0.0.1" },
        stdio: "inherit",
      },
    );
    for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => child.kill(sig));
    child.once("exit", (code) => {
      process.exitCode = code ?? 1;
    });
  } else throw new Error();
} catch {
  console.error(
    "Provider setup or verification failed. Check host, environment and optional SMTP references.",
  );
  process.exitCode = 1;
}
