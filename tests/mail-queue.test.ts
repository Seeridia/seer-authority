import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import test from "node:test";
import { promisify } from "node:util";
import { eq } from "drizzle-orm";
import { createAuthority } from "@/server/authority";
import { mailJob } from "@/server/db/schema";
import { startMailCapture } from "./support/mail-capture";
import { memberLab } from "./support/member";

const run = promisify(execFile);
test("V07 · after an interrupted process, a separate worker delivers only the current queued action", async (t) => {
  const fixture = await memberLab(t);
  const box = await startMailCapture();
  t.after(() => box.close());
  const origin = "https://authority.test:9443";
  const auth = createAuthority(fixture.pool, { ...fixture.config, origin });
  const email = "queue@example.test";
  for (let i = 0; i < 2; i++) {
    const res = await auth.handle(
      new Request(`${origin}/api/v1/identity/sign-up`, {
        method: "POST",
        headers: { origin, "content-type": "application/json" },
        body: JSON.stringify({ email, username: "queue_member" }),
      }),
    );
    assert.equal(res.status, 202);
  }
  const drain = async () => {
    const result = await run(process.execPath, ["--import", "tsx", "scripts/mail-drain.ts"], {
      env: {
        NODE_ENV: "test",
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        ...box.env,
        BETTER_AUTH_URL: origin,
        BETTER_AUTH_SECRET: fixture.config.secret,
        DATABASE_URL: fixture.url,
      },
    }).catch(() => undefined);
    assert.ok(result, "Mail worker process failed");
    assert.ok(!result.stderr && /^sent=[01] unknown=0\n$/.test(result.stdout));
  };
  const rows = await auth.db.select().from(mailJob).where(eq(mailJob.status, "queued"));
  assert.equal(rows.length, 1);
  assert.ok(rows[0]?.payload && !rows[0].payload.includes(email));
  await Promise.all([drain(), drain()]);
  const mail = await box.waitFor(email, "verify");
  assert.ok(mail.url.startsWith(origin));
  assert.equal(box.pending, 0);
  const complete = await auth.db.select().from(mailJob);
  assert.ok(complete.every((job) => job.payload === null));
  assert.deepEqual(complete.map((job) => job.status).sort(), ["expired", "sent"]);
});
