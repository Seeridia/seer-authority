// Only the standalone HTTPS lab preloads this shim. Browser interception
// returns nonce.S256(verifier) as a one-use authorization code.
import { createHash } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT } from "jose";

export function installGoogleFixture() {
  const {
    BETTER_AUTH_URL: origin,
    GOOGLE_CLIENT_ID: clientId,
    GOOGLE_CLIENT_SECRET: secret,
  } = process.env;
  if (
    clientId !== "loopback-google" ||
    !/^https:\/\/authority\.test:\d+$/.test(origin ?? "") ||
    process.env.HOSTNAME !== "127.0.0.1"
  )
    return;

  const used = new Set();
  const keys = generateKeyPair("RS256");
  const kid = "loopback-google-key";
  const transport = globalThis.fetch;
  globalThis.fetch = async (input, init) => {
    const href = input instanceof Request ? input.url : String(input);
    const jwks = href === "https://www.googleapis.com/oauth2/v3/certs";
    if (!jwks && href !== "https://oauth2.googleapis.com/token") return transport(input, init);
    const req = new Request(input, init);
    const invalid = () => new Response(null, { status: 400 });
    if (jwks) {
      if (req.method !== "GET") return invalid();
      const key = await exportJWK((await keys).publicKey);
      return Response.json({ keys: [{ ...key, kid, alg: "RS256", use: "sig" }] });
    }
    if (req.method !== "POST") return invalid();
    const params = new URLSearchParams(await req.text());
    const code = params.get("code") ?? "";
    const verifier = params.get("code_verifier") ?? "";
    const [nonce, challenge] = code.split(".");
    if (
      used.has(code) ||
      !/^[\w-]{43}\.[\w-]{43}$/.test(code) ||
      !/^[\w.~-]{43,128}$/.test(verifier) ||
      challenge !== createHash("sha256").update(verifier).digest("base64url") ||
      params.get("grant_type") !== "authorization_code" ||
      params.get("redirect_uri") !== `${origin}/api/v1/identity/google/callback` ||
      params.get("client_id") !== clientId ||
      !secret ||
      params.get("client_secret") !== secret
    )
      return invalid();
    used.add(code);
    const id_token = await new SignJWT({
      nonce,
      email: "google@example.test",
      email_verified: true,
    })
      .setProtectedHeader({ alg: "RS256", kid })
      .setIssuer("https://accounts.google.com")
      .setSubject("100000000000000000001")
      .setAudience(clientId)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign((await keys).privateKey);
    return Response.json({
      id_token,
      token_type: "Bearer",
      access_token: "local-google",
      expires_in: 300,
    });
  };
}
