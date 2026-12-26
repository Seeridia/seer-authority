import { randomBytes } from "node:crypto";
import { after, before } from "node:test";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import { validateAccess } from "./contracts";
import { registerClient, registerUser } from "./fixtures";
import { testDatabase } from "./postgres";
import { agent, inProcess, relyingParty } from "./protocol";

// Each test file gets its own temporary PostgreSQL cluster in its Node test process.
export const internal = "https://service.test";

export const origin = "https://issuer.test";
export const issuer = `${origin}/api/auth`;
export let server: ReturnType<typeof createAuthority>;
export let database: Awaited<ReturnType<typeof testDatabase>>;
before(async () => {
  database = await testDatabase();
  await migrateDatabase(database.pool);
  server = createAuthority(database.pool, {
    origin,
    serviceOrigin: internal,
    secret: randomBytes(32).toString("hex"),
  });
});
after(async () => database?.close());

export async function postAccess(
  method: "exchange" | "check" | "release" | "notices",
  key: string,
  body: object,
  site = internal,
) {
  const response = await server.handle(
    new Request(`${site}/internal/v1/access/${method}`, {
      method: "POST",
      headers: { "content-type": "application/json", authorization: `Bearer ${key}` },
      body: JSON.stringify(body),
    }),
  );
  if (site === internal) await validateAccess(method, body, response);
  return response;
}

export async function readerCode(label: string) {
  const user = await registerUser(server, label);
  const client = await registerClient(server, user, "reader", `https://${label}.test`);
  const rp = await relyingParty(issuer, client, inProcess(server.handle));
  const browser = agent(origin, server.handle);
  const start = await rp.begin();
  const login = await browser.visit(start.url);
  const consent = await browser.submit(login, {
    action: "login",
    email: user.email,
    password: user.password,
  });
  const callback = await browser.submit(consent, { action: "consent", accept: true });
  const exchange = () =>
    server.handle(
      new Request(`${issuer}/oauth2/token`, {
        method: "POST",
        headers: {
          authorization: `Basic ${Buffer.from(`${client.id}:${client.secret}`).toString("base64")}`,
        },
        body: new URLSearchParams({
          grant_type: "authorization_code",
          code: callback.searchParams.get("code") ?? "",
          redirect_uri: client.callback,
          code_verifier: start.checks.pkceCodeVerifier,
        }),
      }),
    );
  return { user, client, rp, browser, start, callback, exchange };
}

export async function userInfo(token: string) {
  return server.handle(
    new Request(`${issuer}/oauth2/userinfo`, { headers: { authorization: `Bearer ${token}` } }),
  );
}
