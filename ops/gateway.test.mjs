import assert from "node:assert/strict";
import test from "node:test";
import { classify, edgeSettings, frameRoute, matchingRelease, proxyClient, upstream } from "./gateway.mjs";

test("release confirmation requires the same build on both sides of the gateway", () => {
  const id = "af67".repeat(6);
  assert.equal(matchingRelease(id, id), true);
  for (const other of [undefined, "", [id], id + ", " + id, "b".repeat(24)]) {
    assert.equal(matchingRelease(id, other), false);
    assert.equal(matchingRelease(other, id), false);
  }
  for (const invalid of [undefined, "", "latest", "g".repeat(24), "a".repeat(40)])
    assert.equal(matchingRelease(invalid, invalid), false);
  assert.equal(upstream("public", "id.example.test", "192.0.2.1", { "x-seer-release": id }, undefined, "page")["x-seer-release"], undefined);
});

test("confirmation preference is scoped to the private management endpoint", () => {
  const confirmation = "recent." + "a".repeat(43);
  const forward = (edge, route, value = confirmation) =>
    upstream(edge, "id.example", "203.0.113.8", { "x-seer-confirm": value }, "proof", route)["x-seer-confirm"];
  assert.equal(forward("private", "admin"), confirmation);
  assert.equal(forward("private", "admin", "recent"), undefined);
  assert.equal(forward("private", "admin", confirmation + ", " + confirmation), undefined);
  assert.equal(forward("private", "admin", "other"), undefined);
  assert.equal(forward("private", "account"), undefined);
  assert.equal(forward("public", "admin"), undefined);
  assert.equal(forward("service", "service"), undefined);
});

test("only the isolated test origins can opt into direct browser TLS", () => {
  const lab = {
    BETTER_AUTH_URL: "https://authority.test:8443",
    SEER_SERVICE_ORIGIN: "https://access.authority.test:9443",
    SEER_EDGE_PROXY: "lab-direct",
  };
  assert.equal(edgeSettings(lab).proxy, false);
  assert.throws(() => edgeSettings({ ...lab, SEER_EDGE_PROXY: undefined }));
  assert.throws(() => edgeSettings({ ...lab, BETTER_AUTH_URL: "https://id.example" }));
  assert.throws(() => edgeSettings({ ...lab, SEER_SERVICE_ORIGIN: "https://access.example" }));
  const live = {
    BETTER_AUTH_URL: "https://id.example",
    SEER_SERVICE_ORIGIN: "https://access.example:9443",
    SEER_EDGE_PROXY: "traefik-mtls",
    SEER_ACCESS_BIND: "172.19.0.2",
  };
  assert.deepEqual(edgeSettings(live), { proxy: true, bind: "172.19.0.2" });
  for (const mode of ["lab-direct", "off", "", undefined])
    assert.throws(() => edgeSettings({ ...live, SEER_EDGE_PROXY: mode }));
  for (const bind of [undefined, "", "0.0.0.0", "::", "not-an-address"])
    assert.throws(() => edgeSettings({ ...live, SEER_ACCESS_BIND: bind }));
});

test("mTLS proxy uses the first untrusted peer from the right", () => {
  const peer = proxyClient(["192.0.2.0/24", "2001:db8:10::/48"]);
  assert.equal(peer("198.51.100.9, 203.0.113.4"), "203.0.113.4");
  assert.equal(peer("198.51.100.9, 203.0.113.4, 192.0.2.12"), "203.0.113.4");
  assert.equal(peer("2001:db8::4, 2001:db8:10::2, 192.0.2.13"), "2001:db8::4");
  assert.equal(peer("192.0.2.12"), "192.0.2.12");
  for (const invalid of [undefined, "", "a, b", "unknown, 192.0.2.1", "fe80::1%en0", "1".repeat(2049)]) {
    assert.equal(peer(invalid), undefined);
  }
  for (const entries of [["0.0.0.0/0"], ["::/0"], ["192.0.2.1/90"], ["unknown"], {}]) {
    assert.throws(() => proxyClient(entries));
  }
});

test("browser input cannot provide the internal proofs or override the client", () => {
  const input = {
    "x-seer-client-ip": "192.0.2.10",
    "x-seer-service-ingress": "outside",
    "x-seer-private-ingress": "outside",
    "x-forwarded-for": "192.0.2.11",
    "x-real-ip": "192.0.2.12",
  };
  const result = upstream("public", "id.example", "203.0.113.1", input, undefined, "page");
  assert.equal(result["x-seer-client-ip"], "203.0.113.1");
  assert.equal(result["x-forwarded-for"], "203.0.113.1");
  assert.equal(result["x-seer-service-ingress"], undefined);
  assert.equal(result["x-seer-private-ingress"], undefined);
  assert.equal(result["x-real-ip"], undefined);
});

test("center routes and theme assets work on both browser entry points", () => {
  for (const edge of ["public", "private"]) {
    for (const path of ["/account/overview", "/account/activity", "/account/security?edit=password"])
      assert.equal(classify(edge, "GET", path), "page");
    assert.equal(classify(edge, "GET", "/api/v1/me/activity?method=github"), "account");
    for (const action of ["github/pending", "github/signup", "github/associate", "github/cancel", "cancel-change"]) {
      const path = `/api/v1/identity/${action}`;
      assert.equal(classify(edge, "POST", path), "identity");
      assert.equal(classify(edge, "GET", path), undefined);
      assert.equal(classify("service", "POST", path), undefined);
    }
    for (const name of [...Array.from("abcdefgh").flatMap(id => [`${id}.svg`, `${id}-wide.svg`]), "flower.svg", "github.svg", "google.png"])
      assert.equal(classify(edge, "GET", `/visuals/${name}`), "image");
    for (const path of ["/visuals/i.png", "/visuals/other.svg", "/account/settings-old"])
      assert.equal(classify(edge, "GET", path), undefined);
  }
  assert.equal(classify("public", "GET", "/admin"), undefined);
  assert.equal(classify("public", "GET", "/api/v1/admin/overview"), undefined);
});

test("logout receipts are read-only on the account entry points", () => {
  const path = "/api/v1/me/logout-notices";
  for (const edge of ["public", "private"]) {
    assert.equal(classify(edge, "GET", path), "account");
    for (const method of ["HEAD", "POST", "PATCH", "PUT", "DELETE"])
      assert.equal(classify(edge, method, path), undefined);
  }
  for (const edge of ["service", "ops"])
    assert.equal(classify(edge, "GET", path), undefined);
});

test("registration, device scope, policy boundary and dedicated embedded origin", () => {
  for(const path of ["start", "verify", "create", "cancel"])
    assert.equal(classify("public","POST","/api/v1/identity/email/"+path),"identity");
  for (const [method,path] of [["PATCH","apps"],["POST","profile"],["POST","logout-others"],["DELETE","sessions/dev_id/apps/reader"]])
    assert.equal(classify("public",method,"/api/v1/me/"+path),"account");
  for (const edge of ["public","private"])
    assert.equal(classify(edge,"PUT","/api/v1/admin/policies/tests"),edge==="private"?"admin":undefined);
  const route=(edge,method,path)=>frameRoute(edge,"id.example.test","embed.example.test",method,path,"https://embed.example.test");
  assert.equal(route("public","GET","/api/v1/frame?state=1"),true);
  assert.equal(route("public","GET","/api/v1/frame/assets/flower"),true);
  assert.equal(route("public","GET","/api/v1/frame/assets/../admin"),false);
  assert.equal(route("private","POST","/api/v1/frame"),true);
  assert.equal(route("service","POST","/api/v1/frame"),false);
  for(const path of ["/admin","/api/v1/frame/","/sign-in","/api/v1/frame?state=1#"])
    assert.equal(route("public","GET",path),false);
});

test("frame documents and SVGs respect the exact host, listener and private proof", (t) => {
  const issuer = "id.example.test";
  const pub = "login.example.test";
  const priv = "login.private.test:8443";
  const path = "/api/v1/frame";
  const config = {
    SEER_FRAME_ORIGIN: "https://" + pub,
    SEER_PRIVATE_FRAME_ORIGIN: "https://" + priv,
    SEER_SERVICE_ORIGIN: "https://access.example.test",
    SEER_ADMIN_ORIGIN: "https://console.private.test",
  };
  for (const [key, value] of Object.entries(config)) {
    const previous = process.env[key];
    t.after(() => {
      if (previous === undefined) delete process.env[key];
      else process.env[key] = previous;
    });
    process.env[key] = value;
  }
  for (const [method, url] of [["GET", path + "?flow=abc"], ["POST", path], ["GET", path + "/assets/flower"]]) {
    const route = (edge, host, publicOrigin, privateOrigin) =>
      frameRoute(edge, issuer, host, method, url, publicOrigin, privateOrigin);
    assert.ok(route("public", pub));
    assert.ok(route("private", pub));
    assert.ok(route("private", priv));
    assert.equal(route("private", priv, "", ""), false);
    assert.equal(route("private", priv, "", "https://" + priv + "/"), false);
    for (const edge of ["public", "service", "ops"]) {
      assert.equal(route(edge, priv), false);
      assert.equal(route(edge, priv, "https://" + priv), false);
      assert.equal(route(edge, pub, "https://" + pub, "https://" + pub + ":8443"), false);
    }
    for (const host of [issuer + ":8443", "access.example.test", "console.private.test", "*.example.test", pub + "."])
      assert.equal(route("private", host, "", "https://" + host), false);
  }
  for (const url of ["/admin", "/sign-in", path + "/assets/../admin", path + "/assets/flower?x"])
    assert.equal(frameRoute("private", issuer, priv, "GET", url), false);
  assert.equal(frameRoute("private", issuer, priv, "POST", path + "?flow=abc"), false);
  for (const route of ["frame", "image"]) {
    const headers = { "x-seer-private-ingress": "forged", cookie: "example=value" };
    const forward = (edge, host) => upstream(edge, host, "192.0.2.1", headers, "trusted", route);
    assert.equal(forward("public", pub)["x-seer-private-ingress"], undefined);
    assert.equal(forward("private", pub)["x-seer-private-ingress"], undefined);
    assert.equal(forward("private", priv)["x-seer-private-ingress"], "trusted");
    if (route === "image") assert.equal(forward("private", priv).cookie, undefined);
  }
});

test("personal token UI, approval and management routes stay on the private entry", () => {
  const calls = [
    ["GET", "/admin/tokens", "admin"],
    ["GET", "/admin/tokens/new", "admin"],
    ["GET", "/admin/tokens/930a-46c2", "admin"],
    ["GET", "/admin/mcp?tab=agent", "admin"],
    ["POST", "/api/v1/admin/tokens", "admin"],
    ["POST", "/api/v1/admin/tokens/approvals/123/approve", "admin"],
    ["PATCH", "/api/v1/admin/tokens/123", "admin"],
    ["POST", "/api/v1/admin/tokens/123/rotate", "admin"],
    ["GET", "/api/management/v1/me/permissions", "management"],
    ["GET", "/api/management/v1/apps?limit=5", "management"],
    ["POST", "/api/management/v1/groups?preview=true", "management"],
    ["PATCH", "/api/management/v1/users/123", "management"],
    ["PUT", "/api/management/v1/policies/tests", "management"],
    ["DELETE", "/api/management/v1/groups/ops/members/123", "management"],
  ];
  for (const [method, path, route] of calls) {
    assert.equal(classify("private", method, path), route, path);
    for (const edge of ["public", "service", "ops"]) assert.equal(classify(edge, method, path), undefined);
  }
  assert.equal(classify("private", "OPTIONS", "/api/management/v1/me"), undefined);
  assert.equal(classify("private", "POST", "/api/management/v1/tokens"), undefined);
  const allowed = {
    authorization: "Bearer example",
    "content-type": "application/json",
    "idempotency-key": "operation_identifier",
    "if-match": '"2"',
    "x-seer-client": "mcp",
    origin: "https://browser.example",
    "sec-fetch-site": "cross-site",
  };
  const headers = upstream("private", "authority.test", "192.0.2.8", {
    ...allowed,
    "x-seer-confirm": "recent." + "1".repeat(43),
    "x-seer-client-ip": "192.0.2.9",
    "x-seer-private-ingress": "untrusted",
    cookie: "sid=example",
  }, "local-proof", "management");
  for (const [key, value] of Object.entries(allowed)) assert.equal(headers[key],value);
  assert.equal(headers["x-seer-client-ip"], "192.0.2.8");
  assert.equal(headers["x-seer-private-ingress"], "local-proof");
  assert.equal(headers["x-seer-confirm"], undefined);
  assert.equal(headers.cookie, undefined);
});

test("connection discovery, callbacks and tests stay on browser entries", () => {
  const base = "/api/v1/identity/";
  for (const edge of ["public", "private", "ops", "service"]) {
    const web = edge === "public" || edge === "private";
    assert.equal(classify(edge, "GET", "/sign-in/link?result=verify"), web ? "page" : undefined);
    for (const path of ["connections", "connections?client_id=blog"])
      assert.equal(classify(edge, "GET", base + path), web ? "identity" : undefined);
    assert.equal(classify(edge, "POST", base + "connections"), web ? "identity" : undefined);
    assert.equal(classify(edge, "PUT", base + "connections"), undefined);
    for (const id of ["github", "google", "campus", "a", "a-1", "a".repeat(32)]) {
      for (const path of [id + "/callback?code=abc&state=xyz", id + "/test?ticket=abc"]) {
        assert.equal(classify(edge, "GET", base + path), web ? "protocol" : undefined);
        assert.equal(classify(edge, "POST", base + path), undefined);
      }
      assert.equal(classify(edge, "POST", base + id + "/unlink"), undefined);
      {
        const path = id + "/start";
        assert.equal(classify(edge, "POST", base + path), web ? "identity" : undefined);
        assert.equal(classify(edge, "GET", base + path), undefined);
        assert.equal(classify(edge, "POST", base + path + "/extra"), undefined);
      }
    }
    for (const id of ["", "1x", "-x", "A", "a_b", "a.b", "%61", "a".repeat(33),
        "qq", "password", "email", "passkey", "factor", "connections"]) {
      assert.equal(classify(edge, "GET", base + id + "/callback"), undefined);
      assert.equal(classify(edge, "GET", base + id + "/test"), undefined);
      assert.equal(classify(edge, "POST", base + id + "/unlink"), undefined);
    }
    assert.equal(classify(edge, "POST", base + "campus/signup"), undefined);
    assert.equal(classify(edge, "GET", base + "campus/callback/extra"), undefined);
  }
});

test("only private admins can read, update or start a connection test", () => {
  const base = "/api/v1/admin/connections";
  for (const edge of ["private", "public", "ops", "service"]) {
    for (const method of ["GET", "PUT", "POST", "PATCH", "DELETE", "HEAD"]) {
      const admin = edge === "private";
      assert.equal(classify(edge, method, base),
        admin && ["GET", "PUT"].includes(method) ? "admin" : undefined);
      assert.equal(classify(edge, method, base + "/test"),
        admin && method === "POST" ? "admin" : undefined);
      assert.equal(classify(edge, method, base + "/test/other"), undefined);
    }
  }
});
