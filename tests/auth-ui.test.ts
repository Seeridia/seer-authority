import assert from "node:assert/strict";
import test from "node:test";
import { type ComponentProps, createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { type EmailStage, nextEmailStage } from "@/components/auth-email-state";
import { AuthLogin, type LoginSettings } from "@/components/auth-login";
import { mailContinuation, mailProof } from "@/components/auth-mail-link";
import { AuthCode } from "@/components/auth-otp";
import { secondsLeft } from "@/components/auth-resend";
import { AuthorizationCard } from "@/components/authorization-card";
import { temporaryFailure } from "@/components/identity-ui";
import { MailRequest } from "@/components/mail-request";
import { PasswordSignIn } from "@/components/password-sign-in";
import type { DisplayStep } from "@/server/provider/presentation";

function idle() {}
const step: DisplayStep = {
  id: "a".repeat(24),
  clientId: "notebook",
  name: "Notebook",
  host: "notes.example.test",
  iconPixels: null,
  stage: "login",
  shared: [],
  scopes: [],
  identity: undefined,
  choose: false,
  method: undefined,
  expiresAt: 60_000,
};
const connections = [{ id: "github", label: "GitHub" }];

function login(props: LoginSettings) {
  return renderToStaticMarkup(
    createElement(AuthLogin, {
      disabled: false,
      setBusy: idle,
      onExpired: idle,
      clearError: idle,
      submit: idle,
      ...props,
    }),
  );
}

test("Login · show only the supplied app, keep provider guidance after the methods", () => {
  const direct = login({ mail: true, connections });
  assert.match(direct, /登录或注册/);
  assert.doesNotMatch(direct, /request-host|app-tile|Notebook|Blog/);
  const app = login({ mail: true, step, connections });
  assert.match(
    app,
    /Notebook.*notes\.example\.test.*使用 GitHub 继续.*发送验证码.*使用用户名和密码.*关联已有账号.*邮箱相同也不会合并/,
  );
  const password = login({ step, mode: "password", mail: true });
  assert.match(password, /Notebook.*notes\.example\.test.*使用密码登录/);
  assert.match(password, new RegExp(`href="/forgot-password\\?flow=${step.id}"`));
});

test("Login · existing-account and password-only entries offer no registration", () => {
  const email = login({ mail: true, mode: "email", last: "github", connections });
  assert.match(email, /使用已验证的邮箱登录.*发送验证码/);
  assert.doesNotMatch(email, /注册|创建账户|关联已有账号|GitHub/);
  const password = login({ mail: false, last: "email" });
  assert.match(password, /使用用户名和密码/);
  assert.doesNotMatch(password, /注册|发送验证码|忘记密码|清除登录偏好/);
});

test("Login · a remembered method keeps every available alternative", () => {
  const result = login({ last: "github", connections, mail: true });
  assert.match(result, /继续登录.*使用 GitHub 继续.*使用邮箱.*使用用户名和密码.*清除登录偏好/);
  assert.equal(result.match(/data-connection="github"/g)?.length, 1);
});

test("Password · identify the rejected field and retain only the account", () => {
  const props: ComponentProps<typeof PasswordSignIn> = {
    heading: "使用密码登录",
    identifier: "reader",
    busy: false,
    disabled: false,
    label: "登录",
    submit: idle,
    clearError: idle,
    back: idle,
  };
  for (const [status, target] of [
    [400, "email"],
    [401, "password"],
  ] as const) {
    const html = renderToStaticMarkup(createElement(PasswordSignIn, { ...props, status }));
    const fields = html.match(/<input [^>]*>/g) ?? [];
    assert.equal(fields.length, 2);
    assert.match(fields[0] ?? "", /value="reader"/);
    assert.doesNotMatch(fields[1] ?? "", /value=/);
    assert.equal(
      fields.filter((input) => input.includes('aria-describedby="password-error"')).length,
      1,
    );
    assert.match(
      fields.find((input) => input.includes(`id="${target}"`)) ?? "",
      /aria-invalid="true".*aria-describedby="password-error"/,
    );
    assert.match(html, /id="password-error".*role="alert"/);
    assert.match(html, /<button [^>]*disabled=""[^>]*>登录<\/button>/);
  }
});

test("Consent · only newly requested claims can be selected and profile starts off", () => {
  const consent: DisplayStep = {
    ...step,
    stage: "consent",
    identity: { name: "Reader", username: "reader", email: null },
    scopes: ["openid", "profile"],
    shared: ["email"],
  };
  const render = (step: DisplayStep) =>
    renderToStaticMarkup(createElement(AuthorizationCard, { step, disabled: false, send: idle }));
  const html = render(consent);
  assert.match(html, /已允许共享邮箱地址/);
  assert.doesNotMatch(html, /id="grant-email"/);
  assert.match(html, /aria-label="名称和头像"[^>]+role="switch"[^>]+aria-checked="false"/);
  assert.match(html, /拒绝本次授权.*允许并继续/);
  assert.doesNotMatch(
    render({ ...consent, scopes: ["openid"], shared: ["profile"] }),
    /role="switch"/,
  );
  const choose = render({ ...consent, choose: true });
  assert.match(choose, /选择账户.*使用此账户.*使用其他账户.*取消/);
  assert.doesNotMatch(choose, /允许并继续/);
});

test("Mail · cooldown uses the deadline and never resumes early", () => {
  assert.equal(secondsLeft(61_000, 1_000), 60);
  assert.equal(secondsLeft(61_000, 60_999), 1);
  assert.equal(secondsLeft(61_000, 61_000), 0);
  assert.equal(secondsLeft(61_000, 99_000), 0);
});

test("Recovery · retain the verified app when returning to password sign-in", () => {
  const app = renderToStaticMarkup(createElement(MailRequest, { flow: step.id, app: step }));
  assert.match(app, /Notebook.*notes\.example\.test.*重置密码/);
  assert.ok(app.includes(`href="/sign-in?mode=password&amp;flow=${step.id}"`));
  const direct = renderToStaticMarkup(createElement(MailRequest));
  assert.ok(direct.includes('href="/sign-in?mode=password"'));
  assert.doesNotMatch(direct, /request-context|flow=|Notebook/);
});

test("Email · a resend replaces the ticket and clears the old code, cancellation discards both", () => {
  const sent: EmailStage = { name: "code", ticket: "first", code: "123456", resent: false };
  const next = nextEmailStage(sent, "start", { ticket: "second" }, false);
  assert.deepEqual(next, { name: "code", ticket: "second", code: "", resent: true });
  assert.deepEqual(nextEmailStage(sent, "cancel", {}, false), { name: "entry" });
  const markup = renderToStaticMarkup(
    createElement(AuthCode, {
      value: "123",
      onChange: idle,
      disabled: false,
      label: "邮箱验证码",
      errorId: "code-error",
    }),
  );
  assert.match(
    markup,
    /<input [^>]*autoComplete="one-time-code"[^>]*aria-describedby="code-error"[^>]*inputMode="numeric"[^>]*maxLength="6"/,
  );
  assert.equal(markup.match(/data-slot="input-otp-slot"/g)?.length, 6);
});

test("Email · only a verified registration request may reach account creation", () => {
  const sent: EmailStage = { name: "code", ticket: "first", code: "123456", resent: false };
  const signup = { signup: true };
  assert.equal(nextEmailStage({ name: "entry" }, "start", signup, false), undefined);
  assert.equal(nextEmailStage(sent, "verify", signup, true), undefined);
  assert.equal(nextEmailStage({ ...sent, expired: true }, "verify", signup, false), undefined);
  const verified = nextEmailStage(sent, "verify", signup, false);
  assert.ok(verified?.name === "signup");
  assert.deepEqual(verified, { name: "signup", ticket: sent.ticket });
  const result = { location: "/account/overview" };
  assert.deepEqual(nextEmailStage(sent, "verify", result, true), {
    name: "redirect",
    destination: result.location,
  });
  assert.equal(nextEmailStage(sent, "create", result, false), undefined);
  assert.equal(nextEmailStage(verified, "create", result, true), undefined);
  assert.deepEqual(nextEmailStage(verified, "create", result, false, "Reader"), {
    name: "created",
    destination: result.location,
    username: "reader",
  });
});

test("Links · distinguish unavailable inspection from an invalid or expired request", () => {
  for (const status of [0, 429, 500, 503]) assert.equal(temporaryFailure(status), true);
  for (const status of [400, 401, 403, 409]) assert.equal(temporaryFailure(status), false);
});

test("Mail · accept a single link proof and only resume a complete inspected app context", () => {
  const token = "t".repeat(43);
  const proof = `#token=${token}`;
  assert.equal(mailProof(proof), token);
  for (const invalid of [
    "",
    proof.slice(1),
    proof.slice(0, -1),
    `${proof}&token=${token}`,
    `${proof}&flow=${step.id}`,
  ])
    assert.equal(mailProof(invalid), null);
  const app = { flow: step.id, appName: step.name };
  assert.deepEqual(mailContinuation(app), app);
  assert.equal(mailContinuation({ appName: step.name }), undefined);
  assert.equal(mailContinuation({ ...app, appName: "  " }), undefined);
  assert.equal(mailContinuation({ ...app, flow: "https://other.example.test" }), undefined);
});
