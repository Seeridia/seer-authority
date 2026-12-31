import assert from "node:assert/strict";
import type { BrowserContext } from "@playwright/test";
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
    callback.searchParams.set("code", params.get("nonce") + "." + params.get("code_challenge"));
    approvals++;
    return r.fulfill({ status: 302, headers: { location: callback.href } });
  });
  return () => approvals;
}
