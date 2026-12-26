import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import {
  chmod,
  link,
  mkdtemp,
  readFile,
  rm,
  stat,
  symlink,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, before, beforeEach, type TestContext, test } from "node:test";
import { APIError } from "better-auth/api";
import { eq, like } from "drizzle-orm";
import { TOTP, URI } from "otpauth";
import { configureIdentity, createAuthority } from "@/server/authority";
import { account, session, twoFactor, user, verification } from "@/server/db/auth-schema";
import { migrateDatabase } from "@/server/db/migrate";
import { authorityAdmin, membership, principal } from "@/server/db/schema";
import { bootstrapAdmin } from "@/server/identity/bootstrap";
import { spendBackup } from "@/server/identity/private-session";
import { claimStep } from "@/server/identity/totp";
import { registerUser, sessionCookie } from "./support/fixtures";
import { testDatabase } from "./support/postgres";

const settings = {
  origin: "https://bootstrap.example.test",
  secret: randomBytes(48).toString("base64url"),
};
let lab: Awaited<ReturnType<typeof testDatabase>>;
let server: ReturnType<typeof createAuthority>;

before(async () => {
  lab = await testDatabase();
  await migrateDatabase(lab.pool);
  server = createAuthority(lab.pool, settings);
});
after(async () => {
  await lab?.close();
});
beforeEach(async () => {
  await server.db.delete(user);
  await server.db.delete(verification);
});

async function candidate(t: TestContext) {
  const directory = await mkdtemp(join(tmpdir(), "seer-bootstrap-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const member = await registerUser(server, randomUUID());
  const headers = new Headers({ cookie: member.cookie });
  const { password } = member;
  const enrollment = await server.auth.api.enableTwoFactor({ headers, body: { password } });
  if (enrollment.method !== "totp") throw new Error("Expected TOTP enrollment");
  const device = URI.parse(enrollment.totpURI);
  const backupCode = enrollment.backupCodes[0];
  if (!(device instanceof TOTP) || !backupCode) throw new Error("Missing recovery material");
  const enrolled = await server.auth.api.verifyTOTP({
    headers,
    body: { code: device.generate({ timestamp: Date.now() - 30_000 }) },
    returnHeaders: true,
  });
  return {
    target: { userId: member.id, file: join(directory, "grant") },
    device,
    proof: { password, code: device.generate(), backupCode },
    headers: new Headers({ cookie: sessionCookie(enrolled.headers) || member.cookie }),
  };
}

test("issuing a grant creates one private file without conferring authority", async (t) => {
  const { target } = await candidate(t);
  const issue = () => bootstrapAdmin(server.db, settings, { ...target, action: "issue" });
  assert.equal(
    await bootstrapAdmin(server.db, { ...settings, secret: "" }, { ...target, action: "issue" }),
    "denied",
  );
  assert.equal(existsSync(target.file), false);
  assert.equal(await issue(), "issued");
  const file = await stat(target.file);
  assert.ok(file.isFile() && file.size > 0);
  assert.equal(file.mode & 0o777, 0o600);
  assert.equal(file.uid, process.geteuid?.());
  assert.equal(await issue(), "denied");
  assert.equal(await server.db.$count(authorityAdmin), 0);
});

test("completion consumes a real recovery code and TOTP step without leaving a session", async (t) => {
  const { target, proof, headers } = await candidate(t);
  const { db } = server;
  const sessions = await db.$count(session);
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  assert.equal(
    await bootstrapAdmin(db, settings, { ...target, action: "complete", proof }),
    "completed",
  );
  assert.equal(await db.$count(authorityAdmin, eq(authorityAdmin.userId, target.userId)), 1);
  assert.equal(await db.$count(session), sessions);
  assert.equal(existsSync(target.file), false);
  assert.equal(
    await db.transaction((tx) => claimStep(tx, settings.secret, target.userId, proof.code)),
    false,
  );
  const spent = await server.auth.api
    .verifyBackupCode({
      headers,
      body: { code: proof.backupCode, disableSession: true },
    })
    .then(
      () => false,
      (error: unknown) => error instanceof APIError && error.body?.code === "INVALID_BACKUP_CODE",
    );
  assert.ok(spent);
});

test("rolling back after the rehearsal leaves the grant, TOTP step and recovery code usable", async (t) => {
  const { target, proof } = await candidate(t);
  const { db } = server;
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  const request = { ...target, proof, action: "complete" } as const;
  await lab.pool.query(`CREATE FUNCTION stop_commit() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'deferred rollback'; END; $$;
    CREATE CONSTRAINT TRIGGER fail_commit AFTER INSERT ON authority_admin
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION stop_commit();`);
  try {
    await assert.rejects(bootstrapAdmin(db, settings, request), {
      message: "Bootstrap unavailable",
    });
  } finally {
    await lab.pool.query(
      "DROP TRIGGER fail_commit ON authority_admin; DROP FUNCTION stop_commit()",
    );
  }
  assert.ok(existsSync(target.file));
  await db.transaction(async (tx) => {
    await assert.rejects(bootstrapAdmin(tx, settings, request), {
      message: "Bootstrap unavailable",
    });
    assert.equal(await tx.$count(authorityAdmin), 0);
  });
  assert.ok(existsSync(target.file));
  assert.equal(await db.$count(authorityAdmin), 0);
  assert.equal(
    await bootstrapAdmin(db, settings, { ...target, action: "complete", proof }),
    "completed",
  );
});

test("a previously spent step or recovery code cannot be reused for bootstrap", async (t) => {
  const { db } = server;
  const { target, proof, device, headers } = await candidate(t);
  const complete = () => bootstrapAdmin(db, settings, { ...target, action: "complete", proof });
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  assert.ok(
    await db.transaction((tx) => claimStep(tx, settings.secret, target.userId, proof.code)),
  );
  assert.equal(await complete(), "denied");
  await server.auth.api.verifyBackupCode({
    headers,
    body: { code: proof.backupCode, disableSession: true },
  });
  proof.code = device.generate({ timestamp: Date.now() + 30_000 });
  assert.equal(await complete(), "denied");
  assert.equal(await db.$count(authorityAdmin), 0);
  assert.ok(
    await db.transaction((tx) => claimStep(tx, settings.secret, target.userId, proof.code)),
  );
});

test("all three proofs must be current and a failed rehearsal rolls back the whole attempt", async (t) => {
  const { target, proof, device } = await candidate(t);
  const { db } = server;
  const sessions = await db.$count(session);
  const complete = (input: unknown) =>
    bootstrapAdmin(db, settings, {
      ...target,
      action: "complete",
      proof: input,
    });
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  let wrong = device.generate({ timestamp: Date.now() - 300_000 });
  while (device.validate({ token: wrong, window: 1 }) !== null)
    wrong = String((Number(wrong) + 1) % 1_000_000).padStart(6, "0");
  for (const bad of [
    { ...proof, password: randomUUID() },
    { ...proof, code: wrong },
    { ...proof, backupCode: undefined },
    { ...proof, backupCode: randomUUID() },
  ]) {
    assert.equal(await complete(bad), "denied");
    assert.equal(await db.$count(authorityAdmin), 0);
    assert.equal(await db.$count(session), sessions);
  }
  assert.equal(await complete(proof), "completed");
});

test("a group cannot qualify a member and both phases recheck the account and authenticator", async (t) => {
  const { db } = server;
  const { target, proof } = await candidate(t);
  const { userId } = target;
  const ordinary = await registerUser(server, randomUUID(), { group: "authority_admin" });
  const issue = (id = userId) =>
    bootstrapAdmin(db, settings, { ...target, userId: id, action: "issue" });
  const complete = () => bootstrapAdmin(db, settings, { ...target, proof, action: "complete" });
  assert.equal(await issue(ordinary.id), "denied");
  assert.equal(existsSync(target.file), false);
  await db.insert(membership).values({ userId, group: "authority_admin" });
  const factor = eq(twoFactor.userId, userId);
  await db.update(twoFactor).set({ verified: false }).where(factor);
  assert.equal(await issue(), "denied");
  await db.update(twoFactor).set({ verified: true }).where(factor);
  assert.equal(await issue(), "issued");
  const member = eq(user.id, userId);
  const subject = eq(principal.userId, userId);
  await db.update(principal).set({ disabled: true }).where(subject);
  assert.equal(await complete(), "denied");
  await db.update(principal).set({ disabled: false }).where(subject);
  await db.update(user).set({ emailVerified: false }).where(member);
  assert.equal(await complete(), "denied");
  await db.update(user).set({ emailVerified: true, twoFactorEnabled: false }).where(member);
  assert.equal(await complete(), "denied");
  await db.update(user).set({ twoFactorEnabled: true }).where(member);
  await db.update(twoFactor).set({ verified: false }).where(factor);
  assert.equal(await complete(), "denied");
  await db
    .update(twoFactor)
    .set({ verified: true, lockedUntil: new Date(Date.now() + 60_000) })
    .where(factor);
  assert.equal(await complete(), "denied");
  await db.update(twoFactor).set({ lockedUntil: null }).where(factor);
  await db.delete(account).where(eq(account.userId, userId));
  assert.equal(await complete(), "denied");
  assert.equal(await db.$count(authorityAdmin), 0);
});

test("the grant must be an exclusive, owner-only regular file in a private directory", async (t) => {
  const { target, proof } = await candidate(t);
  const { file } = target;
  const { db } = server;
  const issue = () => bootstrapAdmin(db, settings, { ...target, action: "issue" });
  const complete = (path = file) =>
    bootstrapAdmin(db, settings, { ...target, file: path, action: "complete", proof });
  await chmod(dirname(file), 0o755);
  assert.equal(await issue(), "denied");
  assert.equal(existsSync(file), false);
  await chmod(dirname(file), 0o700);
  await writeFile(file, Buffer.alloc(0), { mode: 0o600 });
  assert.equal(await issue(), "denied");
  assert.equal((await stat(file)).size, 0);
  await unlink(file);
  assert.equal(await issue(), "issued");
  await chmod(file, 0o640);
  assert.equal(await complete(), "denied");
  await chmod(file, 0o600);
  const alias = `${file}.alias`;
  await symlink(file, alias);
  assert.equal(await complete(alias), "denied");
  await unlink(alias);
  await link(file, alias);
  assert.equal(await complete(), "denied");
  await unlink(alias);
  const grant = await readFile(file);
  await writeFile(file, randomBytes(grant.length));
  assert.equal(await complete(), "denied");
  await writeFile(file, grant);
  assert.equal(await complete(), "completed");
});

test("a grant is bound to a stable id, expires, and cannot be revived by a fresh issuance", async (t) => {
  const { db } = server;
  const a = await candidate(t);
  const b = await candidate(t);
  const issue = (target: typeof a.target) =>
    bootstrapAdmin(db, settings, { action: "issue", ...target });
  const complete = (subject: typeof a) =>
    bootstrapAdmin(db, settings, {
      action: "complete",
      userId: subject.target.userId,
      file: a.target.file,
      proof: subject.proof,
    });
  assert.equal(await issue(a.target), "issued");
  assert.equal(await complete(b), "denied");
  assert.equal(await issue(b.target), "denied");
  await db
    .update(verification)
    .set({ expiresAt: new Date(0) })
    .where(like(verification.identifier, "seer.bootstrap.%"));
  assert.equal(await complete(a), "denied");
  assert.equal(await issue(b.target), "issued");
  assert.equal(await complete(b), "denied");
  assert.equal(
    await bootstrapAdmin(db, settings, { ...b.target, action: "complete", proof: b.proof }),
    "completed",
  );
});

test("even a disabled pre-existing admin permanently closes an outstanding grant", async (t) => {
  const { db } = server;
  const { target, proof } = await candidate(t);
  const other = await registerUser(server, randomUUID());
  const complete = () => bootstrapAdmin(db, settings, { ...target, action: "complete", proof });
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  await db.insert(authorityAdmin).values({ userId: other.id });
  await db.update(principal).set({ disabled: true }).where(eq(principal.userId, other.id));
  assert.equal(await complete(), "denied");
  await db.delete(authorityAdmin).where(eq(authorityAdmin.userId, other.id));
  assert.equal(await complete(), "denied");
  assert.equal(await db.$count(authorityAdmin), 0);
});

test("competing grants have one winner and deleting that admin never reopens bootstrap", async (t) => {
  const { db } = server;
  const a = await candidate(t);
  const b = await candidate(t);
  const issue = (target: typeof a.target) =>
    bootstrapAdmin(db, settings, { ...target, action: "issue" });
  const results = await Promise.all([issue(a.target), issue(b.target)]);
  assert.deepEqual(results.toSorted(), ["denied", "issued"]);
  const [winner, loser] = results[0] === "issued" ? [a, b] : [b, a];
  const complete = () =>
    bootstrapAdmin(db, settings, { ...winner.target, action: "complete", proof: winner.proof });
  assert.deepEqual((await Promise.all([complete(), complete()])).toSorted(), [
    "completed",
    "denied",
  ]);
  assert.equal(await db.$count(authorityAdmin), 1);
  await db.delete(user).where(eq(user.id, winner.target.userId));
  assert.equal(await db.$count(authorityAdmin), 0);
  assert.equal(await issue(loser.target), "denied");
  assert.equal(
    await bootstrapAdmin(
      db,
      { ...settings, secret: randomBytes(48).toString("base64url") },
      { ...loser.target, action: "issue" },
    ),
    "denied",
  );
});

test("CLI defaults to closed, rejects extra arguments and accepts proofs only on stdin", async (t) => {
  const { target, device, proof } = await candidate(t);
  function run(args: string[], configured = true, input = "") {
    return new Promise<number>((resolve, reject) => {
      const child = execFile(
        process.execPath,
        ["--import", "tsx", "scripts/bootstrap.ts", ...args],
        {
          env: {
            PATH: process.env.PATH,
            NODE_ENV: "test",
            TSX_DISABLE_CACHE: "1",
            DATABASE_URL: lab.url,
            BETTER_AUTH_URL: settings.origin,
            BETTER_AUTH_SECRET: settings.secret,
            SEER_BOOTSTRAP_USER_ID: target.userId,
            SEER_BOOTSTRAP_FILE: configured ? target.file : undefined,
          },
          // Each invocation includes a cold tsx start, also under parallel test load.
          timeout: 30_000,
        },
        (error, stdout, stderr) => {
          if (error?.killed) return reject(new Error("Bootstrap CLI timed out"));
          const status = error?.code ?? 0;
          const expected = status === 2 ? "denied" : args[0] === "issue" ? "issued" : "completed";
          if (typeof status !== "number" || stdout || stderr !== `bootstrap: ${expected}\n`) {
            return reject(new Error("Unexpected CLI output or exit"));
          }
          resolve(status);
        },
      );
      child.stdin?.end(input);
    });
  }
  assert.equal(await run(["issue"], false), 2);
  assert.equal(await run(["issue", "extra"]), 2);
  assert.equal(existsSync(target.file), false);
  assert.equal(await run(["issue"]), 0);
  assert.equal(await run(["complete"], true, "{"), 2);
  // Generate the current proof after the preceding four processes have exited.
  assert.equal(
    await run(["complete"], true, JSON.stringify({ ...proof, code: device.generate() })),
    0,
  );
  assert.equal(await server.db.$count(authorityAdmin), 1);
});

test("V09 · both bootstrap phases reject a pending address change and the grant cannot cross a security version", async (t) => {
  const { db } = server;
  const { target, proof } = await candidate(t);
  const issue = () => bootstrapAdmin(db, settings, { ...target, action: "issue" });
  const complete = () => bootstrapAdmin(db, settings, { ...target, action: "complete", proof });
  const account = eq(principal.userId, target.userId);
  const future = new Date(Date.now() + 60_000);
  await db.update(principal).set({ emailChangeUntil: future }).where(account);
  assert.equal(await issue(), "denied");
  await db.update(principal).set({ emailChangeUntil: null }).where(account);
  assert.equal(await issue(), "issued");
  await db.update(principal).set({ emailChangeUntil: future }).where(account);
  assert.equal(await complete(), "denied");
  await db.update(principal).set({ emailChangeUntil: null, securityVersion: 9 }).where(account);
  assert.equal(await complete(), "denied");
  assert.equal(await db.$count(authorityAdmin), 0);
});

test("V09 · missing evidence is denied, but genuine file errors are unavailable without details", async (t) => {
  const { target, proof } = await candidate(t);
  const { db } = server;
  const complete = (file: string) =>
    bootstrapAdmin(db, settings, { ...target, file, action: "complete", proof });
  assert.equal(await complete(target.file), "denied");
  const invalid = join(dirname(target.file), "x".repeat(320));
  await assert.rejects(complete(invalid), { message: "Bootstrap unavailable" });
  await assert.rejects(
    bootstrapAdmin(db, settings, { ...target, file: invalid, action: "issue" }),
    { message: "Bootstrap unavailable" },
  );
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  assert.equal(await complete(target.file), "completed");
});

test("V09 · an unconfirmed temporary session deletion is unavailable and rolls the entire rehearsal back", async (t) => {
  const { db } = server;
  const { target, proof } = await candidate(t);
  const complete = () => bootstrapAdmin(db, settings, { ...target, action: "complete", proof });
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  const sessions = await db.$count(session);
  await lab.pool.query(`CREATE FUNCTION block_rehearsal() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NULL; END; $$;
    CREATE TRIGGER keep_session BEFORE DELETE ON "session" FOR EACH ROW EXECUTE FUNCTION block_rehearsal();`);
  try {
    await assert.rejects(complete(), { message: "Bootstrap unavailable" });
    assert.equal(await db.$count(session), sessions);
    assert.equal(await db.$count(authorityAdmin), 0);
    assert.ok(existsSync(target.file));
  } finally {
    await lab.pool.query(
      'DROP TRIGGER keep_session ON "session"; DROP FUNCTION block_rehearsal();',
    );
  }
  assert.equal(await complete(), "completed");
});

test("V09 · the bootstrap rehearsal must leave an independent recovery method", async (t) => {
  const { target, proof } = await candidate(t);
  const { db } = server;
  const { userId } = target;
  assert.equal(await bootstrapAdmin(db, settings, { ...target, action: "issue" }), "issued");
  const codes = async () =>
    (await server.auth.api.viewBackupCodes({ body: { userId } })).backupCodes;
  const rest = (await codes()).filter((code) => code !== proof.backupCode);
  await db.transaction(async (tx) => {
    const auth = configureIdentity(tx, settings);
    for (const code of rest) await spendBackup(tx, auth, userId, code);
  });
  assert.equal(
    await bootstrapAdmin(db, settings, { ...target, action: "complete", proof }),
    "denied",
  );
  assert.equal(await db.$count(authorityAdmin), 0);
  assert.equal((await codes()).length, 1);
});
