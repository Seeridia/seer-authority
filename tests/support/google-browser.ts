import assert from "node:assert/strict";
import type { BrowserContext } from "@playwright/test";
import type { Lab } from "./https";

export async function interceptGoogle(context: BrowserContext, origin: string, origins: string[]) {
  let approvals = 0;
  await context.route("**/*", async (r) => {
    const dest = new URL(r.request().url());
    if (origins.includes(dest.origin)) return r.continue();
    if (dest.origin !== "https://accounts.google.com" || dest.pathname !== "/o/oauth2/v2/auth")
      return r.abort();
    const params = dest.searchParams;
    const callback = new URL("/api/v1/identity/google/callback", origin);
    assert.equal(params.get("redirect_uri"), callback.href);
    assert.equal(params.get("client_id"), "loopback-google");
    assert.equal(params.get("code_challenge_method"), "S256");
    const state = params.get("state");
    assert.ok(state);
    callback.searchParams.set("state", state);
    callback.searchParams.set("code", `${params.get("nonce")}.${params.get("code_challenge")}`);
    approvals++;
    return r.fulfill({ status: 302, headers: { location: callback.href } });
  });
  return () => approvals;
}

// Chromium can follow a 303 without routing the next hop through Playwright.
// Check the real test redirect and cookie, then start a fresh navigation
// so the Google fixture, never public DNS, handles the authorization URL.
export async function interceptGoogleTest(context: BrowserContext, lab: Lab) {
  await context.route(`${lab.origin}/api/v1/identity/google/test?*`, async (route) => {
    const res = await lab.request(route.request().url());
    assert.equal(res.status, 303);
    const location = res.headers.get("location");
    assert.ok(location?.startsWith("https://accounts.google.com/o/oauth2/v2/auth?"));
    const cookies = res.headers.getSetCookie();
    assert.equal(cookies.length, 1);
    const cookie = cookies[0] ?? "";
    assert.ok(cookie.startsWith("__Host-seer.external."));
    await route.fulfill({
      contentType: "text/html",
      headers: {
        "set-cookie": cookie,
        "referrer-policy": "no-referrer",
        "cache-control": "no-store",
        refresh: `0; url=${location}`,
      },
      body: "<!doctype html><title>Authorization</title>",
    });
  });
}
