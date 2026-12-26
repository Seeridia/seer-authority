import { randomBytes } from "node:crypto";
import type { TestContext } from "node:test";
import { createAuthority } from "@/server/authority";
import { migrateDatabase } from "@/server/db/migrate";
import type { Mail } from "@/server/identity/mail";
import { testDatabase } from "./postgres";

export const memberOrigin = "https://member.test";
export const password = () => randomBytes(24).toString("base64url");

export async function memberLab(t: TestContext) {
  const fixture = await testDatabase();
  t.after(() => fixture.close());
  await migrateDatabase(fixture.pool);
  const inbox: Mail[] = [];
  const config = {
    origin: memberOrigin,
    secret: password(),
    mailer: async (mail: Mail) => {
      inbox.push(mail);
    },
  };
  const center = createAuthority(fixture.pool, config);
  const client = (server = center) => {
    const jar = new Map<string, string>();
    const cookies = () => [...jar].map(([key, value]) => `${key}=${value}`).join("; ");
    async function post(action: string, input: object = {}, headers: Record<string, string> = {}) {
      const res = await server.handle(
        new Request(`${memberOrigin}/api/v1/identity/${action}`, {
          method: "POST",
          headers: {
            origin: memberOrigin,
            cookie: cookies(),
            "content-type": "application/json",
            ...headers,
          },
          body: JSON.stringify(input),
        }),
      );
      for (const line of res.headers.getSetCookie()) {
        const part = line.split(";")[0] || "";
        const i = part.indexOf("=");
        if (i < 0) continue;
        if (part.slice(i + 1)) jar.set(part.slice(0, i), part.slice(i + 1));
        else jar.delete(part.slice(0, i));
      }
      return res;
    }
    const session = () =>
      server.auth.api.getSession({ headers: new Headers({ cookie: cookies() }) });
    return { post, cookies, session, jar };
  };
  async function deliver() {
    await center.deliverMail();
    const item = inbox.at(-1);
    if (!item || !("url" in item)) throw new Error("No action in mailbox");
    const url = new URL(item.url);
    if (url.origin !== memberOrigin || url.search) throw new Error("Invalid message target");
    const token = new URLSearchParams(url.hash.slice(1)).get("token");
    if (!token) throw new Error("Missing link");
    return token;
  }
  return { ...fixture, center, inbox, config, client, deliver };
}

export async function enroll(lab: Awaited<ReturnType<typeof memberLab>>, label = "fixture") {
  const email = `${label}@example.test`,
    username = label.replaceAll("-", "_"),
    phrase = password();
  const { post } = lab.client();
  if ((await post("sign-up", { email, username })).status !== 202)
    throw new Error("Registration unavailable");
  const activate = await post("verify-email", { token: await lab.deliver(), password: phrase });
  if (activate.status !== 201) throw new Error("Activation unavailable");
  const credentials = { identifier: email, password: phrase };
  const signIn = async () => {
    const device = lab.client();
    if ((await device.post("sign-in", credentials)).status !== 200)
      throw new Error("Login unavailable");
    return device;
  };
  return { email, username, credentials, phrase, signIn };
}
