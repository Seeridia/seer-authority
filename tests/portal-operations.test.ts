import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { eq } from "drizzle-orm";
import { account, user } from "@/server/db/auth-schema";
import { auditEvent } from "@/server/db/schema";
import { placeholderEmail } from "@/server/identity/address";
import { registerClient, registerUser } from "./support/fixtures";
import { enroll, memberLab, memberOrigin } from "./support/member";
import { agent, inProcess, relyingParty } from "./support/protocol";

function access(lab: Awaited<ReturnType<typeof memberLab>>, cookie: string) {
  return async (path: string, method = "GET", body?: object, version?: string) =>
    lab.center.handle(
      new Request(`${memberOrigin}/api/v1/me/${path}`, {
        method,
        headers: {
          origin: memberOrigin,
          cookie,
          "content-type": "application/json",
          ...(version ? { "if-match": `"${version}"` } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
}

test("P6 · the activity summary covers the full filtered window, not just the visible page", async (t) => {
  const lab = await memberLab(t);
  const owner = await registerUser(lab.center, "timeline");
  const call = access(lab, owner.cookie);
  const event = (action: string, days = 1) => ({
    id: randomUUID(),
    requestId: randomUUID(),
    actor: owner.id,
    action,
    reason: action,
    decision: "allowed" as const,
    at: new Date(Date.now() - days * 86400000),
  });
  await lab.center.db
    .insert(auditEvent)
    .values([
      ...Array.from({ length: 22 }, () => event("consent.allow")),
      event("application.logout"),
      event("consent.withdraw", 10),
      event("consent.withdraw", 32),
      { ...event("consent.allow"), actor: randomUUID() },
      { ...event("consent.allow"), decision: "denied" },
    ]);
  const recent = "activity?days=7&category=applications&result=allowed";
  const res = await call(recent);
  assert.equal(res.status, 200);
  const first = await res.json();
  assert.equal(first.items.length, 20);
  assert.deepEqual(first.summary, { login: 0, applications: 22, account: 0, logout: 1 });
  const next = await call(recent + "&before=" + first.next).then((r) => r.json());
  assert.deepEqual(next.summary, first.summary);
  assert.equal(next.items.length, 3);
  assert.equal(next.next, null);
  const month = await call("activity?days=30&category=applications").then((r) => r.json());
  assert.equal(month.summary.applications, 24);
  const original = await call("activity?category=applications").then((r) => r.json());
  assert.deepEqual(Object.keys(original).sort(), ["items", "next"]);
  for (const query of ["days=31", "days=7&days=30", "days=0"])
    assert.equal((await call("activity?" + query)).status, 400);
});

test("P7 · profile changes are atomic, new browser alerts opt in and never contain raw agent strings", async (t) => {
  const lab = await memberLab(t);
  const owner = await enroll(lab, "alerts");
  const browser = await owner.signIn();
  const call = access(lab, browser.cookies());
  const profile = await call("profile").then((r) => r.json());
  assert.equal(profile.loginAlerts, false);
  assert.equal(
    (await call("profile", "PATCH", { avatar: "https://tracker.example.test/" }, profile.version))
      .status,
    400,
  );
  const updated = await call(
    "profile",
    "PATCH",
    { name: "Alice", username: "New_handle", loginAlerts: true },
    profile.version,
  );
  assert.equal(updated.status, 200);
  const fresh = await call("profile").then((r) => r.json());
  assert.equal(fresh.name, "Alice");
  assert.equal(fresh.username, "new_handle");
  assert.equal(fresh.loginAlerts, true);
  assert.equal((await call("profile", "PATCH", { name: "stale" }, profile.version)).status, 412);
  const other = lab.client();
  const headers = { "user-agent": "Mozilla/5.0 Macintosh Chrome/140.0 private-suffix" };
  assert.equal((await other.post("sign-in", owner.credentials, headers)).status, 200);
  assert.equal((await other.post("sign-in", owner.credentials, headers)).status, 200);
  await lab.center.deliverMail();
  const alerts = lab.inbox.filter((m) => m.kind === "new-login");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]?.to, owner.email);
  const activity = await call("activity?category=login").then((r) => r.json());
  assert.equal(activity.items[0].device, "Chrome · macOS");
  assert.doesNotMatch(JSON.stringify(activity), /private-suffix|requestId/);
  assert.equal((await call("activity?category=bogus")).status, 400);
  assert.equal((await call("profile", "PATCH", { loginAlerts: false }, fresh.version)).status, 200);
  await owner.signIn();
  assert.equal((await lab.center.deliverMail()).sent, 0);
});

test("P7 · an application password login queues a single alert before consent", async (t) => {
  const lab = await memberLab(t);
  const owner = await registerUser(lab.center, "appalerts");
  const call = access(lab, owner.cookie);
  const { version } = await call("profile").then((r) => r.json());
  assert.equal((await call("profile", "PATCH", { loginAlerts: true }, version)).status, 200);
  const client = await registerClient(lab.center, owner, "reader", "https://alerts.test");
  const rp = await relyingParty(`${memberOrigin}/api/auth`, client, inProcess(lab.center.handle));
  const browser = agent(memberOrigin, lab.center.handle);
  const { url } = await rp.begin("consent");
  const login = await browser.visit(url);
  const consent = await browser.submit(login, {
    action: "login",
    email: owner.email,
    password: owner.password,
  });
  assert.equal(consent.pathname, "/consent");
  assert.ok(browser.jar.has("__Host-seer.login-notice"));
  await lab.center.deliverMail();
  const alerts = lab.inbox.filter((m) => m.kind === "new-login");
  assert.equal(alerts.length, 1);
  assert.equal(alerts[0]?.to, owner.email);
  await browser.submit(consent, { action: "consent", accept: true });
  assert.equal((await lab.center.deliverMail()).sent, 0);
});

test("P8/P19 · first address is bound only after reauthentication and a session-specific one-use code", async (t) => {
  const lab = await memberLab(t);
  const owner = await registerUser(lab.center, "bind");
  const other = await registerUser(lab.center, "occupied");
  await lab.center.db
    .insert(account)
    .values({ id: randomUUID(), userId: owner.id, providerId: "github", accountId: "5937" });
  await lab.center.db
    .update(user)
    .set({ email: placeholderEmail(owner.id), emailVerified: false })
    .where(eq(user.id, owner.id));
  const call = access(lab, owner.cookie);
  const { context } = await call("profile").then((r) => r.json());
  const send = (data: object) => call("profile", "POST", data, context);
  const email = "bound@example.test";
  assert.equal((await send({ action: "bind-email", email })).status, 403);
  assert.equal(
    (await send({ action: "bind-email", email: other.email, password: owner.password })).status,
    202,
  );
  assert.equal((await lab.center.deliverMail()).sent, 0);
  const first = await send({ action: "bind-email", email, password: owner.password }).then((r) =>
    r.json(),
  );
  assert.ok(first.ticket);
  const second = await send({ action: "resend", email, ticket: first.ticket }).then((r) =>
    r.json(),
  );
  assert.notEqual(first.ticket, second.ticket);
  assert.equal((await lab.center.deliverMail()).sent, 1);
  const mail = lab.inbox.at(-1);
  assert.ok(mail && "code" in mail && mail.to === email);
  const data = { action: "confirm-email", ticket: second.ticket, code: mail.code };
  assert.equal((await access(lab, other.cookie)("profile", "POST", data, context)).status, 403);
  assert.equal((await send({ ...data, ticket: first.ticket })).status, 400);
  assert.equal(
    (await send({ ...data, code: mail.code === "000000" ? "123456" : "000000" })).status,
    400,
  );
  assert.equal((await send(data)).status, 200);
  assert.equal((await send(data)).status, 403);
  assert.equal((await call("profile").then((r) => r.json())).email, "b•••@example.test");
});

test("P9/P17 · recent email proof permits a first key or password only in the issuing session", async (t) => {
  const lab = await memberLab(t);
  const device = lab.client();
  const email = "new_person@example.test";
  const { ticket } = await device.post("email/start", { email }).then((r) => r.json());
  await lab.center.deliverMail();
  const mail = lab.inbox.at(-1);
  assert.ok(mail && "code" in mail);
  assert.equal((await device.post("email/verify", { ticket, code: mail.code })).status, 200);
  assert.equal((await device.post("email/create", { ticket, username: "new_person" })).status, 200);
  const profile = await access(lab, device.cookies())("profile").then((r) => r.json());
  assert.equal(profile.recentEmail, true);
  assert.equal(profile.recentGithub, false);
  assert.equal((await device.post("passkey/register-options", { name: "Laptop" })).status, 200);
  const pass = randomUUID();
  assert.equal((await device.post("change-password", { newPassword: pass })).status, 200);
  assert.equal(await device.session(), null);
  const next = lab.client();
  assert.equal((await next.post("sign-in", { identifier: email, password: pass })).status, 200);
  assert.equal((await next.post("passkey/register-options", { name: "Laptop" })).status, 403);
});
