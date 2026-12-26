import { execFileSync, spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import { githubFromEnv } from "../src/server/identity/github";
import { verifySmtp } from "../src/server/identity/mail";

const keys = new Set([
  "SEER_SMTP_USER",
  "SEER_SMTP_PASSWORD",
  "FEISHU_SMTP_USER",
  "FEISHU_SMTP_PASSWORD",
]);
function readProviders(skipSmtp: boolean) {
  const env = { ...process.env };
  if (skipSmtp || !env.SEER_PROVIDER_REFS) return env;
  // The optional helper only resolves SMTP. Do not pass Web, GitHub, or DB
  // credentials and auth proofs into its process environment.
  const helper = Object.fromEntries(
    Object.entries(process.env).filter(([name]) =>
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
try {
  const [command, scope, ...extra] = process.argv.slice(2);
  if (extra.length || (scope && (command !== "verify" || !["github", "smtp"].includes(scope))))
    throw new Error();
  const env = readProviders(scope === "github");
  if (command === "verify") {
    if (!env.BETTER_AUTH_URL) throw new Error();
    if (scope !== "github") {
      if (!(await verifySmtp(env, env.BETTER_AUTH_URL))) throw new Error();
      console.log("PASS SMTP TLS and authentication. No message sent.");
    }
    if (
      scope === "github" ||
      (scope !== "smtp" && (env.GITHUB_CLIENT_ID || env.GITHUB_CLIENT_SECRET))
    ) {
      const github = githubFromEnv(env, env.BETTER_AUTH_URL);
      const challenge = () => randomBytes(32).toString("base64url");
      const url = await github?.authorize(challenge(), challenge());
      if (
        url?.origin !== "https://github.com" ||
        url.pathname !== "/login/oauth/authorize" ||
        url.searchParams.get("client_id") !== env.GITHUB_CLIENT_ID ||
        url.searchParams.get("code_challenge_method") !== "S256" ||
        !url.searchParams.get("code_challenge") ||
        url.searchParams.get("redirect_uri") !==
          `${env.BETTER_AUTH_URL}/api/v1/identity/github/callback`
      )
        throw new Error();
      const auth = Buffer.from(`${env.GITHUB_CLIENT_ID}:${env.GITHUB_CLIENT_SECRET}`).toString(
        "base64",
      );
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
  } else if (command === "start" || command === "drain") {
    const drain = command === "drain";
    if (drain) {
      delete env.GITHUB_CLIENT_ID;
      delete env.GITHUB_CLIENT_SECRET;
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
