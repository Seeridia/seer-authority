import { isPrivate } from "../admin/ingress";
import { readJson } from "../body";
import { registeredClient } from "../provider/request";
import { denied, type Identity, rejected, reply, unavailable } from "./common";
import { allowedConnections } from "./connection-policy";
import { emailLogin } from "./email-login";
import { externalCallback, externalStart, testRedirect } from "./external";
import { factorRequest } from "./factors";
import { lifecycle } from "./lifecycle";
import { describeConnection, linkRequest } from "./link";
import { completeLogin, signIn } from "./login";
import { passkeyRequest } from "./passkeys";
import { preferenceCookie } from "./portal-events";

export async function identityRequest(app: Identity, req: Request, action: string) {
  const route = action.match(/^([a-z][a-z0-9-]{0,31})\/(start|callback|test)$/);
  if (req.method === "GET") {
    try {
      if (action === "connections") {
        const params = new URL(req.url).searchParams;
        const id = params.get("client_id");
        if (
          params.size !== 1 ||
          !id ||
          !/^[\w-]{1,128}$/.test(id) ||
          !(await registeredClient(
            app.db,
            id,
            isPrivate(app.settings, req.headers),
            app.settings.catalog,
          ))
        )
          return rejected(400);
        return reply(200, {
          connections: (await allowedConnections(app.db, app.settings, id)).map(describeConnection),
        });
      }
      if (route?.[1] && route[2] === "callback") return await externalCallback(app, req, route[1]);
      if (route?.[1] && route[2] === "test") return await testRedirect(app, req, route[1]);
    } catch {
      return unavailable();
    }
  }
  if (req.method !== "POST") return rejected(404);
  if (req.headers.get("origin") !== app.settings.origin || new URL(req.url).search) return denied();
  const data = await readJson(req, 32768);
  if (!data) return rejected();
  try {
    if (action === "clear-preference")
      return reply(200, {}, new Headers({ "set-cookie": preferenceCookie("") }));
    if (action === "sign-in") return await signIn(app, req, data);
    if (action === "complete-login") return await completeLogin(app, req, data);
    if (action.startsWith("email/")) return await emailLogin(app, req, action, data);
    if (action === "connections") return await linkRequest(app, req, data);
    if (route?.[1] && route[2] === "start" && route[1] !== "factor")
      return await externalStart(app, req, route[1], data);
    // Pre-upgrade signup links carry no proof of the new intent.
    if (action.startsWith("github/")) return rejected(400, "invalid_link");
    if (action.startsWith("passkey/")) return await passkeyRequest(app, req, action, data);
    if (action.startsWith("factor/") || action === "change-password")
      return await factorRequest(app, req, action, data);
    return (await lifecycle(app, req, action, data)) ?? rejected(404);
  } catch {
    return unavailable();
  }
}
