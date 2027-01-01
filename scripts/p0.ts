import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { chromium } from "@playwright/test";
import { configureIdentity, createAuthority } from "../src/server/authority";
import { migrateDatabase } from "../src/server/db/migrate";
import { directoryGroup } from "../src/server/db/schema";
import { findIdentity, keyed } from "../src/server/identity/common";
import { spendBackup } from "../src/server/identity/private-session";
import { accountBrowser } from "../tests/support/accounts-browser";
import { exercise } from "../tests/support/browser";
import {
  deployLabClients,
  registerClient,
  registerUser,
  requestWithoutNonce,
} from "../tests/support/fixtures";
import { laboratory } from "../tests/support/https";
import { identityBrowser } from "../tests/support/identity-browser";
import { startMailCapture } from "../tests/support/mail-capture";
import { testDatabase } from "../tests/support/postgres";
import { startSite } from "../tests/support/site";
import { demonstrate } from "./demo";

async function checkDisabledMail(databaseUrl: string) {
  const lab = await laboratory();
  try {
    const { origin } = lab;
    await lab.start(databaseUrl, randomBytes(32).toString("hex"));
    for (const path of ["sign-up", "sign-in", "forgot-password"]) {
      const response = await lab.request(`${origin}/${path}`);
      assert.equal(response.status, 200);
      const html = await response.text();
      assert.ok(!html.includes("<form") && !html.includes("发送验证码"));
      if (path === "forgot-password") assert.ok(html.includes("暂时无法重置密码"));
      else {
        const heading = html.match(/<h1\b[^>]*>(.*?)<\/h1>/s)?.[1];
        assert.equal(heading?.replace(/<[^>]+>/g, "").trim(), "登录");
        assert.ok(html.includes("使用用户名和密码"));
      }
    }
    for (const path of ["sign-up", "email/start", "forgot-password"]) {
      const post = await lab.request(
        `${origin}/api/v1/identity/${path}`,
        "POST",
        { origin, "content-type": "application/json" },
        JSON.stringify({
          email: "local@example.test",
          ...(path === "sign-up" ? { username: "offline" } : {}),
        }),
      );
      assert.equal(post.status, 503);
    }
    console.log(
      "PASS V07 disabled SMTP hides email actions and rejects submissions, password remains available",
    );
  } finally {
    await lab.close();
  }
}
let phase = "isolated database";
async function main() {
  const db = await testDatabase();
  try {
    await migrateDatabase(db.pool);
    const accounts =
      process.argv.includes("--accounts") || process.argv.includes("--accounts-only");
    if (accounts) {
      phase = "disabled mail";
      await checkDisabledMail(db.url);
    }
    phase = "loopback TLS";
    const lab = await laboratory();
    let capture: Awaited<ReturnType<typeof startMailCapture>> | undefined;
    try {
      const { origin, serviceOrigin } = lab;
      const secret = randomBytes(32).toString("hex");
      const authority = createAuthority(db.pool, { origin, serviceOrigin, secret });
      phase = "test clients";
      await authority.db
        .insert(directoryGroup)
        .values({ key: "blog-administrators", name: "博客编辑组" });
      const owner = await registerUser(authority, "registrar");
      const reader = await registerClient(
        authority,
        owner,
        "reader",
        lab.reader,
        `${lab.reader}/logout/backchannel`,
      );
      const admin = await registerClient(
        authority,
        owner,
        "admin",
        lab.manager,
        `${lab.manager}/logout/backchannel`,
        { group: "blog-administrators" },
      );
      const directory = await registerClient(authority, owner, "admin", lab.manager, undefined, {
        group: "directory-owners",
        groups: true,
        callbackPath: "/directory/callback",
      });
      const bindings = await deployLabClients(authority, {
        directory,
        "blog-admin": admin,
        blog: reader,
      });
      const privateKey = randomBytes(32).toString("hex");
      lab.privateIngress(privateKey);
      phase = "standalone startup";
      capture = await startMailCapture();
      await lab.start(db.url, secret, {
        ...bindings,
        SEER_PRIVATE_INGRESS_KEY: privateKey,
        ...capture.env,
        ...(!process.argv.includes("--demo") && {
          GITHUB_CLIENT_ID: "loopback-fixture",
          GITHUB_CLIENT_SECRET: randomBytes(24).toString("hex"),
        }),
      });
      phase = "discovery";
      const a = await startSite(lab, reader);
      const b = await startSite(lab, admin);
      const native = await lab.request(
        `${lab.issuer}/oauth2/authorize?${requestWithoutNonce(directory)}`,
      );
      assert.equal(native.status, 400);
      assert.equal(native.headers.get("location"), null);
      assert.equal(native.headers.get("set-cookie"), null);
      console.log("PASS V06 missing nonce rejected for a registered group client");
      const user = await registerUser(authority, "applicant");
      const operator = await registerUser(authority, "operator", {
        totp: true,
        group: "blog-administrators",
      });
      assert.equal((await lab.request(`${origin}/internal/v1/access/check`, "POST")).status, 404);
      console.log("PASS standalone HTTPS and independent discovery");
      phase = "Chromium launch";
      const systemChrome =
        process.platform === "darwin" && existsSync("/Applications/Google Chrome.app");
      const demo = process.argv.includes("--demo");
      const smoke = process.argv.includes("--smoke");
      const browser = await chromium.launch({
        headless: !demo || smoke,
        handleSIGINT: !demo,
        handleSIGTERM: !demo,
        channel:
          process.env.P0_BROWSER ||
          (!existsSync(chromium.executablePath()) && systemChrome ? "chrome" : undefined),
        args: lab.args,
      });
      console.log("PASS Chromium", browser.version());
      try {
        if (demo) {
          phase = "local interactive demo";
          await demonstrate(browser, lab, user, operator, smoke, capture.latestMail);
          return;
        }
        const identityOnly = process.argv.includes("--identity-only");
        if (!process.argv.includes("--accounts-only") && !identityOnly)
          await exercise(browser, lab, a, b, user, operator, (name) => {
            phase = name;
          });
        if (identityOnly || process.argv.includes("--accounts"))
          await identityBrowser(
            browser,
            lab,
            reader,
            await registerUser(authority, "atlas"),
            (name) => {
              phase = name;
            },
          );
        if (accounts)
          await accountBrowser(
            browser,
            lab,
            capture,
            (name) => {
              phase = name;
            },
            {
              async ageSession(email) {
                const member = await findIdentity(authority.db, email);
                assert.ok(member);
                const aged = await db.pool.query(
                  `UPDATE "session" SET created_at=now()-interval '2 days' WHERE user_id=$1`,
                  [member.id],
                );
                assert.equal(aged.rowCount, 1);
                // Advance only this synthetic account's preceding one-minute
                // window together with the two-day-old device.
                await db.pool.query(
                  "UPDATE identity_attempt SET expires_at=expires_at-interval '2 days' WHERE bucket=$1",
                  [keyed(secret, `security.account.${member.id.toLowerCase()}`)],
                );
              },
              async setManagerLock(username, locked) {
                const member = await findIdentity(authority.db, username);
                assert.ok(member);
                if (locked) await authority.setMembership(member.id, "blog-administrators", true);
                const result = await db.pool.query(
                  "UPDATE two_factor SET locked_until=$1 WHERE user_id=$2",
                  [locked ? new Date(Date.now() + 60_000) : null, member.id],
                );
                assert.equal(result.rowCount, 1);
              },
              async keepFinalBackup(username) {
                const member = await findIdentity(authority.db, username);
                assert.ok(member);
                await authority.db.transaction(async (tx) => {
                  const auth = configureIdentity(tx, { origin, serviceOrigin, secret });
                  const body = { userId: member.id };
                  const { backupCodes } = await auth.api.viewBackupCodes({ body });
                  for (const code of backupCodes.slice(1))
                    await spendBackup(tx, auth, member.id, code);
                  assert.equal((await auth.api.viewBackupCodes({ body })).backupCodes.length, 1);
                });
              },
            },
          );
      } finally {
        await browser.close();
      }
    } finally {
      await lab.close();
      await capture?.close();
    }
  } finally {
    await db.close();
  }
}

main().catch((error: unknown) => {
  // Errors from a browser or OAuth client may include callback URLs and secrets.
  console.error("FAIL", phase, error instanceof Error ? error.name : "unknown");
  if (error instanceof Error) {
    const location = error.stack?.match(/(?:tests\/support|scripts)\/[\w-]+\.ts:\d+:\d+/);
    if (location) console.error(location[0]);
  }
  process.exitCode = 1;
});
