// This module is preloaded exclusively in the isolated HTTPS browser lab.
// The real app still starts the OAuth transaction, verifies its cookie, state
// and issuer, and performs the complete server-side S256 token exchange.
import { createHash } from "node:crypto";

export function installGithubFixture() {
  const origin = process.env.BETTER_AUTH_URL;
  if (
    process.env.GITHUB_CLIENT_ID !== "loopback-fixture" ||
    !/^https:\/\/authority\.test:\d+$/.test(origin ?? "") ||
    process.env.HOSTNAME !== "127.0.0.1"
  )
    return;

  const used = new Set();
  const transport = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const href = input instanceof Request ? input.url : String(input);
    const url = new URL(href);
    if (url.hostname.endsWith(".test") || url.hostname === "127.0.0.1")
      return transport(input, init);
    const request = new Request(input, init);
    const invalid = () => new Response(null, { status: 400 });
    if (href === "https://github.com/login/oauth/access_token" && request.method === "POST") {
      const params = new URLSearchParams(await request.text());
      const code = params.get("code") ?? "";
      const verifier = params.get("code_verifier") ?? "";
      const challenge = createHash("sha256").update(verifier).digest("base64url");
      const [id, proof] = code.split(".");
      if (
        used.has(code) ||
        !/^(8517|8518|8519)$/.test(id) ||
        !verifier ||
        proof !== challenge ||
        params.get("redirect_uri") !== `${origin}/api/v1/identity/github/callback` ||
        params.get("client_id") !== process.env.GITHUB_CLIENT_ID ||
        params.get("client_secret") !== process.env.GITHUB_CLIENT_SECRET
      )
        return invalid();
      used.add(code);
      return Response.json({ access_token: `local-${id}`, token_type: "bearer" });
    }
    const id = /^Bearer local-(851[789])$/.exec(request.headers.get("authorization") ?? "")?.[1];
    if (!id || request.method !== "GET") return invalid();
    if (href === "https://api.github.com/user")
      return Response.json({ id: Number(id), login: `orbit-${id}` });
    if (href === "https://api.github.com/user/emails") return Response.json([]);
    return invalid();
  };
}
