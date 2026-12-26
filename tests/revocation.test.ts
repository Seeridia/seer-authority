import assert from "node:assert/strict";
import { test } from "node:test";
import { readStep } from "@/server/provider/browser-step";
import {
  database,
  issuer,
  origin,
  postAccess,
  readerCode,
  server,
  userInfo,
} from "./support/authority";
import { registerClient, registerUser } from "./support/fixtures";
import { agent, inProcess, relyingParty } from "./support/protocol";

test("V05 · an accepted or rejected consent cannot be submitted twice", async () => {
  const user = await registerUser(server, "once");
  const client = await registerClient(server, user, "reader", "https://once.test");
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  for (const accept of [true, false]) {
    const start = await rp.begin("consent");
    let page = await browser.visit(start.url);
    if (page.pathname === "/sign-in")
      page = await browser.submit(page, {
        action: "login",
        email: user.email,
        password: user.password,
      });
    assert.equal(page.pathname, "/consent");
    const snapshot = new Map(browser.jar);
    const result = await browser.submit(page, { action: "consent", accept });
    assert.equal(result.searchParams.has("code"), accept);
    if (!accept) assert.equal(result.searchParams.get("error"), "access_denied");
    for (const [name, value] of snapshot) browser.jar.set(name, value);
    const again = await browser.request("/api/v1/interaction", {
      flow: page.searchParams.get("flow"),
      action: "consent",
      accept: true,
    });
    assert.equal(again.status, 403);
  }
});

test("V05 · withdrawal before code or between issuance and redemption survives re-consent", async () => {
  const user = await registerUser(server, "withdraw");
  const client = await registerClient(server, user, "reader", "https://withdraw.test");
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const first = await rp.begin();
  const login = await browser.visit(first.url);
  const consent = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const code = await browser.submit(consent, { action: "consent", accept: true });
  const parallel = await browser.visit((await rp.begin("consent")).url);
  assert.equal(parallel.pathname, "/consent");
  await server.withdraw(user.id, client.id);
  const stale = await browser.request("/api/v1/interaction", {
    action: "consent",
    flow: parallel.searchParams.get("flow"),
    accept: true,
  });
  assert.equal(stale.status, 403);
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.equal(silent.searchParams.get("error"), "consent_required");
  const next = await rp.begin();
  const newConsent = await browser.visit(next.url);
  assert.equal(newConsent.pathname, "/consent");
  const valid = await browser.submit(newConsent, { action: "consent", accept: true });
  const response = await server.handle(
    new Request(`${issuer}/oauth2/token`, {
      method: "POST",
      headers: {
        authorization: `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString("base64")}`,
      },
      body: new URLSearchParams({
        grant_type: "authorization_code",
        code: code.searchParams.get("code") ?? "",
        redirect_uri: client.callback,
        code_verifier: first.checks.pkceCodeVerifier,
      }),
    }),
  );
  assert.equal(response.status, 400);
  assert.equal((await response.json()).error, "invalid_grant");
  await rp.redeem(valid, next.checks);
});

test("V05 · admission is single-use, client-bound, and ends after a central logout", async () => {
  const user = await registerUser(server, "admit");
  const first = await registerClient(server, user, "reader", "https://app-one.test");
  const other = await registerClient(server, user, "reader", "https://app-two.test");
  const rp = await relyingParty(issuer, first, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const consent = await browser.submit(await browser.visit(url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const { tokens } = await rp.redeem(callback, checks);
  const token = { idToken: tokens.id_token };
  assert.equal((await postAccess("exchange", first.service, token, origin)).status, 404);
  assert.equal((await postAccess("exchange", "not-the-service", token)).status, 401);
  assert.equal((await postAccess("exchange", other.service, token)).status, 403);
  const result = await Promise.all([
    postAccess("exchange", first.service, token),
    postAccess("exchange", first.service, token),
  ]);
  assert.deepEqual(result.map((r) => r.status).sort(), [201, 409]);
  const success = result.find((r) => r.status === 201);
  assert.ok(success);
  const { accessId, maxAgeSeconds } = await success.json();
  assert.match(accessId, /^acc_[\w-]{8,96}$/);
  assert.equal(maxAgeSeconds, 60);
  assert.equal((await postAccess("check", other.service, { accessId })).status, 403);
  assert.equal((await postAccess("release", other.service, { accessId })).status, 204);
  assert.equal((await postAccess("check", first.service, { accessId })).status, 200);
  assert.equal((await postAccess("check", first.service, { accessId, role: "admin" })).status, 400);
  const logout = await browser.request("/api/auth/sign-out", {});
  assert.equal(logout.status, 200);
  assert.equal((await postAccess("check", first.service, { accessId })).status, 403);
  const retry = await browser.visit((await rp.begin("none")).url);
  assert.equal(retry.searchParams.get("error"), "login_required");
});

test("V05 · a withdrawal racing provider persistence cannot leave a usable late token", async () => {
  const { exchange, user, client } = await readerCode("atomic-issue");
  const pool = database.pool;
  const guard = await pool.connect();
  // Deterministic pause after policy validation and before the provider writes.
  // This trigger is installed in a disposable test database only.
  await guard.query(`
    CREATE FUNCTION pause_test_insert() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(50701); RETURN NEW; END; $$;
    CREATE TRIGGER pause_issue BEFORE INSERT ON oauth_access_token
      FOR EACH ROW EXECUTE FUNCTION pause_test_insert();
    SELECT pg_advisory_lock(50701);
  `);
  let response: Promise<Response> | undefined;
  let withdrawal: Promise<void> | undefined;
  try {
    response = exchange();
    let waiting = false;
    for (let i = 0; i < 300 && !waiting; i++) {
      const result = await guard.query(
        "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=50701 AND NOT granted",
      );
      waiting = result.rowCount === 1;
      if (!waiting) await new Promise((done) => setTimeout(done, 5));
    }
    assert.ok(waiting, "provider reached the insert");
    let done = false;
    withdrawal = server.withdraw(user.id, client.id).then(() => {
      done = true;
    });
    let contended = false;
    for (let i = 0; i < 300 && !done && !contended; i++) {
      const result = await guard.query(
        "SELECT 1 FROM pg_locks WHERE locktype='transactionid' AND NOT granted",
      );
      contended = Boolean(result.rowCount);
      if (!done && !contended) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(done || contended);
  } finally {
    await guard.query("SELECT pg_advisory_unlock(50701)");
    await Promise.allSettled([response, withdrawal]);
    await guard.query(
      "DROP TRIGGER pause_issue ON oauth_access_token; DROP FUNCTION pause_test_insert()",
    );
    guard.release();
  }
  const result = await response;
  await withdrawal;
  const active = await pool.query(
    "SELECT 1 FROM oauth_access_token WHERE user_id=$1 AND revoked IS NULL",
    [user.id],
  );
  assert.equal(active.rowCount, 0);
  assert.ok([200, 400].includes(result.status));
  if (result.ok) {
    const token = await result.json();
    const info = await server.handle(
      new Request(`${issuer}/oauth2/userinfo`, {
        headers: { authorization: `Bearer ${token.access_token}` },
      }),
    );
    assert.equal(info.status, 401);
    assert.equal(
      (await postAccess("exchange", client.service, { idToken: token.id_token })).status,
      403,
    );
  }
});

test("V05 · native TOTP cannot outlive withdrawal before the first session", async () => {
  const owner = await registerUser(server, "mfa-before-owner");
  const user = await registerUser(server, "mfa-before", {
    totp: true,
    group: "community-managers",
  });
  assert.ok(user.totp);
  const app = await registerClient(server, owner, "admin", "https://mfa-before.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const challenge = await browser.submit(await browser.visit((await rp.begin()).url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.equal(challenge.pathname, "/challenge");
  await server.withdraw(user.id, app.id);
  const stale = await browser.request("/api/v1/interaction", {
    flow: challenge.searchParams.get("flow"),
    action: "totp",
    code: user.totp.generate(),
  });
  assert.equal(stale.status, 403);
  const again = await browser.visit((await rp.begin("none")).url);
  assert.equal(again.searchParams.get("error"), "login_required");
});

test("V05 · a changed or unverified address cannot authorize, including after token issuance", async () => {
  const { user, client, rp, start, callback, browser } = await readerCode("change-address");
  const { tokens } = await rp.redeem(callback, start.checks);
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.ok(silent.searchParams.has("code"));
  await server.changeEmail(user.id, "changed@example.test");
  assert.equal(
    (await postAccess("exchange", client.service, { idToken: tokens.id_token })).status,
    403,
  );
  assert.equal((await userInfo(tokens.access_token)).status, 401);
  const retry = await browser.visit((await rp.begin("none")).url);
  assert.equal(retry.searchParams.get("error"), "access_denied");
  const visitor = await registerUser(server, "address-not-verified", { unverified: true });
  const other = agent(origin, server.handle);
  const refused = await other.submit(await other.visit((await rp.begin()).url), {
    action: "login",
    email: visitor.email,
    password: visitor.password,
  });
  assert.equal(refused.searchParams.get("error"), "access_denied");
  assert.equal(refused.searchParams.has("code"), false);
});

test("V05 · disabling and re-enabling a client invalidates codes, tokens, old consent and access", async () => {
  const { user, client, rp, start, callback, browser } = await readerCode("paused-client");
  const { tokens } = await rp.redeem(callback, start.checks);
  const active = await postAccess("exchange", client.service, { idToken: tokens.id_token });
  assert.equal(active.status, 201);
  const { accessId } = await active.json();
  const old = await rp.begin("none");
  const unspent = await browser.visit(old.url);
  assert.ok(unspent.searchParams.has("code"));
  await server.enableClient(client.id, false);
  const stopped = await browser.request((await rp.begin()).url);
  assert.equal(stopped.status, 400);
  assert.equal(stopped.headers.get("location"), null);
  await server.enableClient(client.id, true);
  assert.equal((await userInfo(tokens.access_token)).status, 401);
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  await assert.rejects(rp.redeem(unspent, old.checks));
  const retry = await browser.visit((await rp.begin("none")).url);
  assert.equal(retry.searchParams.get("error"), "consent_required");
  const fresh = await rp.begin();
  const newCode = await browser.submit(await browser.visit(fresh.url), {
    action: "consent",
    accept: true,
  });
  const login = await rp.redeem(newCode, fresh.checks);
  assert.ok(login.claims.sub === user.id);
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
});

test("V05 · disabled accounts lose active sessions and cannot log back in", async () => {
  const { user, client, rp, start, callback, browser } = await readerCode("suspended");
  const { tokens } = await rp.redeem(callback, start.checks);
  const { accessId } = await (
    await postAccess("exchange", client.service, { idToken: tokens.id_token })
  ).json();
  await server.disableAccount(user.id, true);
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  assert.equal((await userInfo(tokens.access_token)).status, 401);
  const retry = await browser.visit((await rp.begin("none")).url);
  assert.equal(retry.searchParams.get("error"), "login_required");
  const step = await browser.visit((await rp.begin()).url);
  const result = await browser.request("/api/v1/interaction", {
    flow: step.searchParams.get("flow"),
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.equal(result.status, 401);
  assert.equal(result.headers.get("set-cookie"), null);
  await server.disableAccount(user.id, false);
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  const sessions = await database.pool.query('SELECT 1 FROM "session" WHERE user_id=$1', [user.id]);
  assert.equal(sessions.rowCount, 0);
});

test("V05 · removing then restoring one management group never revives that authorization", async () => {
  const user = await registerUser(server, "move-group", {
    totp: true,
    group: "community-managers",
  });
  const owner = await registerUser(server, "move-group-owner");
  const manager = await registerClient(server, owner, "admin", "https://move-group.test");
  const reader = await registerClient(server, owner, "reader", "https://move-reader.test");
  const rp = await relyingParty(issuer, manager, inProcess(server.handle));
  const ordinary = await relyingParty(issuer, reader, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const start = await rp.begin();
  const challenge = await browser.submit(await browser.visit(start.url), {
    action: "login",
    email: user.email,
    password: user.password,
  });
  assert.ok(user.totp);
  const consent = await browser.submit(challenge, { action: "totp", code: user.totp.generate() });
  const code = await browser.submit(consent, { action: "consent", accept: true });
  const { tokens } = await rp.redeem(code, start.checks);
  const result = await postAccess("exchange", manager.service, { idToken: tokens.id_token });
  assert.equal(result.status, 201);
  const { accessId, maxAgeSeconds } = await result.json();
  assert.equal(maxAgeSeconds, 0);
  const first = await ordinary.begin();
  const allowA = await browser.submit(await browser.visit(first.url), {
    action: "consent",
    accept: true,
  });
  const a = await ordinary.redeem(allowA, first.checks);
  const readerAccess = await (
    await postAccess("exchange", reader.service, { idToken: a.tokens.id_token })
  ).json();
  const inFlight = await browser.visit((await rp.begin()).url);
  assert.equal(inFlight.pathname, "/challenge");
  await server.setMembership(user.id, "community-managers", false);
  assert.equal((await postAccess("check", manager.service, { accessId })).status, 403);
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.equal(silent.searchParams.get("error"), "access_denied");
  await server.setMembership(user.id, "community-managers", true);
  const stale = await browser.request("/api/v1/interaction", {
    flow: inFlight.searchParams.get("flow"),
    action: "totp",
    code: user.totp.generate({ timestamp: Date.now() + 30000 }),
  });
  assert.equal(stale.status, 403);
  assert.equal((await userInfo(tokens.access_token)).status, 401);
  assert.equal((await postAccess("check", manager.service, { accessId })).status, 403);
  assert.equal(
    (await postAccess("check", reader.service, { accessId: readerAccess.accessId })).status,
    200,
  );
});

test("V05 · expired transaction and step-up proof cannot be used for an exchange", async () => {
  const { user, client, exchange } = await readerCode("expiry");
  await database.pool.query(
    "UPDATE auth_transaction SET expires_at=now() WHERE client_id=$1 AND user_id=$2",
    [client.id, user.id],
  );
  assert.equal((await exchange()).status, 400);
  const admin = await registerClient(server, user, "admin", "https://proof-expired.test");
  const manager = await registerUser(server, "aged-mfa", {
    totp: true,
    group: "community-managers",
  });
  assert.ok(manager.totp);
  const rp = await relyingParty(issuer, admin, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const { url, checks } = await rp.begin();
  const challenge = await browser.submit(await browser.visit(url), {
    action: "login",
    email: manager.email,
    password: manager.password,
  });
  const consent = await browser.submit(challenge, {
    action: "totp",
    code: manager.totp.generate(),
  });
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const { tokens } = await rp.redeem(callback, checks);
  await database.pool.query(
    "UPDATE auth_transaction SET verified_at=now()-interval '5 minutes' WHERE client_id=$1 AND user_id=$2",
    [admin.id, manager.id],
  );
  assert.equal(
    (await postAccess("exchange", admin.service, { idToken: tokens.id_token })).status,
    403,
  );
});

test("V05 · withdrawal during a previously consented silent request stops code delivery", async () => {
  const { user, client, rp, browser } = await readerCode("atomic-code");
  const { url } = await rp.begin("none");
  // Pause the actual provider at its last write, after policy checks. The
  // withdrawal must complete before the browser receives any redirect.
  const observer = await database.pool.connect();
  let pending: Promise<Response> | undefined;
  await observer.query(`
    CREATE FUNCTION pause_code() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(50702); RETURN NEW; END; $$;
    CREATE TRIGGER pause_code BEFORE INSERT ON verification FOR EACH ROW EXECUTE FUNCTION pause_code();
    SELECT pg_advisory_lock(50702);
  `);
  try {
    pending = browser.request(url);
    let blocked = false;
    for (let n = 0; n < 300 && !blocked; n++) {
      const locks = await observer.query(
        "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=50702 AND NOT granted",
      );
      blocked = Boolean(locks.rowCount);
      if (!blocked) await new Promise((done) => setTimeout(done, 5));
    }
    assert.ok(blocked);
    await server.withdraw(user.id, client.id);
  } finally {
    await observer.query("SELECT pg_advisory_unlock(50702)");
    await pending?.catch(() => undefined);
    await observer.query("DROP TRIGGER pause_code ON verification; DROP FUNCTION pause_code()");
    observer.release();
  }
  const result = await pending;
  assert.equal(result.status, 302);
  const callback = new URL(result.headers.get("location") ?? "");
  assert.equal(callback.searchParams.has("code"), false);
  assert.equal(callback.searchParams.get("error"), "access_denied");
  assert.ok(callback.searchParams.get("state") === url.searchParams.get("state"));
  assert.equal(
    (await browser.visit((await rp.begin("none")).url)).searchParams.get("error"),
    "consent_required",
  );
});

test("V05 · releasing twice and releasing an unknown service reference have no effect on other grants", async () => {
  const { client, exchange } = await readerCode("release");
  const { id_token } = await (await exchange()).json();
  const { accessId } = await (
    await postAccess("exchange", client.service, { idToken: id_token })
  ).json();
  assert.equal(
    (await postAccess("release", client.service, { accessId: "acc_unknown123" })).status,
    204,
  );
  assert.equal((await postAccess("check", client.service, { accessId })).status, 200);
  for (let i = 0; i < 2; i++)
    assert.equal((await postAccess("release", client.service, { accessId })).status, 204);
  assert.equal((await postAccess("check", client.service, { accessId })).status, 403);
  assert.equal((await postAccess("exchange", client.service, { idToken: id_token })).status, 409);
});

test("V05 · a retry arriving after sign-out cannot resurrect an in-flight browser step", async () => {
  const { browser, rp } = await readerCode("retry-after-out");
  const step = await browser.visit((await rp.begin("login")).url);
  const id = step.searchParams.get("flow");
  const secret = server.auth.options.secret;
  assert.ok(id && secret);
  const headers = new Headers({ cookie: [...browser.jar].map(([k, v]) => `${k}=${v}`).join("; ") });
  const claimed = await readStep(server.db, secret, headers, id);
  assert.ok(await claimed?.claim());
  assert.equal((await browser.request("/api/auth/sign-out", {})).status, 200);
  await claimed?.retry();
  assert.ok(!(await readStep(server.db, secret, headers, id)));
});

test("V05 · suspension commits before or after a whole login, never midway through a session insert", async () => {
  const owner = await registerUser(server, "suspend-owner");
  const user = await registerUser(server, "suspend-insert");
  const app = await registerClient(server, owner, "reader", "https://suspend-insert.test");
  const rp = await relyingParty(issuer, app, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const step = await browser.visit((await rp.begin()).url);
  const observer = await database.pool.connect();
  await observer.query(`
    CREATE FUNCTION pause_session() RETURNS trigger LANGUAGE plpgsql AS $$
    BEGIN PERFORM pg_advisory_xact_lock(50703); RETURN NEW; END; $$;
    CREATE TRIGGER pause_session BEFORE INSERT ON "session" FOR EACH ROW EXECUTE FUNCTION pause_session();
    SELECT pg_advisory_lock(50703);
  `);
  let login: Promise<Response> | undefined;
  let disable: Promise<void> | undefined;
  try {
    login = browser.request("/api/v1/interaction", {
      action: "login",
      email: user.email,
      password: user.password,
      flow: step.searchParams.get("flow"),
    });
    let blocked = false;
    for (let n = 0; n < 300 && !blocked; n++) {
      const locks = await observer.query(
        "SELECT 1 FROM pg_locks WHERE locktype='advisory' AND objid=50703 AND NOT granted",
      );
      blocked = Boolean(locks.rowCount);
      if (!blocked) await new Promise((done) => setTimeout(done, 5));
    }
    assert.ok(blocked);
    let done = false;
    disable = server.disableAccount(user.id, true).then(() => {
      done = true;
    });
    let contended = false;
    for (let n = 0; n < 300 && !done && !contended; n++) {
      const locks = await observer.query(
        "SELECT 1 FROM pg_locks WHERE locktype='transactionid' AND NOT granted",
      );
      contended = Boolean(locks.rowCount);
      if (!contended) await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.ok(done || contended);
  } finally {
    await observer.query("SELECT pg_advisory_unlock(50703)");
    await Promise.allSettled([login, disable]);
    await observer.query('DROP TRIGGER pause_session ON "session"; DROP FUNCTION pause_session()');
    observer.release();
  }
  await Promise.all([login, disable]);
  await server.disableAccount(user.id, false);
  const sessions = await database.pool.query('SELECT 1 FROM "session" WHERE user_id=$1', [user.id]);
  assert.equal(sessions.rowCount, 0);
  const silent = await browser.visit((await rp.begin("none")).url);
  assert.equal(silent.searchParams.get("error"), "login_required");
});
