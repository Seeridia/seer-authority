import assert from "node:assert/strict";
import { test } from "node:test";
import { adminAlias, classify, upstream, webauthnOrigins } from "../ops/gateway.mjs";

test("verification gateway · only the exact methods are available on their intended edge", () => {
  const admin = "/api/v1/admin/verification";
  const discovery = "/.well-known/webauthn";
  for (const edge of ["public", "private", "service", "ops"]) {
    const web = edge === "private" || edge === "public";
    for (const action of [
      "methods",
      "options",
      "status",
      "register-options",
      "register",
      "register-cancel",
      "remove",
      "preference",
    ]) {
      const path = `/api/v1/identity/factor/${action}`;
      assert.equal(classify(edge, "POST", path), web ? "identity" : undefined);
      assert.equal(classify(edge, "GET", path), undefined);
      assert.equal(classify(edge, "POST", `${path}/extra`), undefined);
    }
    for (const method of ["GET", "PUT", "POST", "PATCH", "DELETE"]) {
      const allowed = edge === "private" && ["GET", "PUT"].includes(method);
      assert.equal(classify(edge, method, admin), allowed ? "admin" : undefined);
      assert.equal(
        classify(edge, method, discovery),
        web && method === "GET" ? "webauthn" : undefined,
      );
    }
    assert.equal(classify(edge, "GET", `${discovery}?origin=other`), undefined);
    assert.equal(classify(edge, "POST", "/api/auth/two-factor/verify-security-key"), undefined);
  }
});

test("verification gateway · issuer RP only trusts configured isolated frame origins", () => {
  const issuer = "id.example.test";
  const frame = "https://frame.example.test";
  for (const value of [
    "http://frame.example.test",
    `https://${issuer}`,
    `${frame}/`,
    `${frame}:443`,
    "https://user@frame.example.test",
    "https://frame.example.test.",
  ]) {
    assert.deepEqual(webauthnOrigins("public", issuer, value), []);
  }
  assert.deepEqual(webauthnOrigins("public", issuer, frame), [frame]);
  assert.deepEqual(webauthnOrigins("service", issuer, frame), []);
  const privateFrame = "https://frame.private.test:8443";
  const admin = "https://console.private.test";
  assert.deepEqual(webauthnOrigins("public", issuer, frame, privateFrame, admin), [frame]);
  assert.deepEqual(webauthnOrigins("private", issuer, frame, privateFrame, admin), [
    frame,
    privateFrame,
    admin,
  ]);
  assert.deepEqual(webauthnOrigins("public", issuer, "", privateFrame), []);
  assert.deepEqual(webauthnOrigins("private", issuer, "", privateFrame), [privateFrame]);
  for (const edge of ["service", "ops"])
    assert.deepEqual(webauthnOrigins(edge, issuer, frame, privateFrame, admin), []);
  for (const collision of [frame, `${frame}:8443`]) {
    assert.deepEqual(webauthnOrigins("public", issuer, frame, collision), []);
    assert.deepEqual(webauthnOrigins("private", issuer, frame, collision), [collision]);
  }
});

test("private management alias checks the listener, route and dedicated hostname", () => {
  const issuer = "id.example.test";
  const host = "admin.private.test";
  const alias = "https://" + host;
  const frame = "https://frame.example.test";
  for (const edge of ["public", "private", "service", "ops"]) {
    const allowed = edge === "private";
    for (const route of ["admin", "management", "asset", "image"])
      assert.equal(adminAlias(edge, issuer, host, route, alias), allowed);
    for (const route of [
      "identity",
      "account",
      "page",
      "frame",
      "webauthn",
      "ops",
      "service",
      undefined,
    ])
      assert.equal(adminAlias(edge, issuer, host, route, alias), false);
    assert.deepEqual(
      webauthnOrigins(edge, issuer, frame, undefined, alias),
      allowed ? [frame, alias] : edge === "public" ? [frame] : [],
    );
  }
  for (const value of [
    "",
    "http://" + host,
    alias + "/",
    alias + ":443",
    "https://127.0.0.1",
    alias + ".",
    "https://user@" + host,
    "https://" + issuer,
  ]) {
    assert.equal(adminAlias("private", issuer, host, "admin", value), false);
    assert.deepEqual(webauthnOrigins("private", issuer, frame, undefined, value), [frame]);
  }
  for (const collision of [frame, frame + ":8443"]) {
    assert.equal(
      adminAlias("private", issuer, new URL(collision).host, "admin", collision, frame),
      false,
    );
    for (const edge of ["public", "private"])
      assert.deepEqual(webauthnOrigins(edge, issuer, frame, "", collision), []);
  }
  const forged = upstream(
    "private",
    issuer,
    "127.0.0.1",
    { "x-seer-admin-origin": alias },
    "proof",
    "admin",
  );
  assert.equal(Reflect.get(forged, "x-seer-admin-origin"), undefined);
});
