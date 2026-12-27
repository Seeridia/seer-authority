import { readJson } from "../body";
import { denied, type Identity, rejected, reply, unavailable } from "./common";
import { emailLogin } from "./email-login";
import { factorRequest } from "./factors";
import { githubCallback, githubRequest } from "./github-link";
import { lifecycle } from "./lifecycle";
import { completeLogin, signIn } from "./login";
import { passkeyRequest } from "./passkeys";
import { preferenceCookie } from "./portal-events";

export async function identityRequest(app: Identity, req: Request, action: string) {
  if (req.method === "GET" && action === "github/callback") return githubCallback(app, req);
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
    if (action.startsWith("github/")) return await githubRequest(app, req, action, data);
    if (action.startsWith("passkey/")) return await passkeyRequest(app, req, action, data);
    if (action.startsWith("factor/") || action === "change-password")
      return await factorRequest(app, req, action, data);
    return (await lifecycle(app, req, action, data)) ?? rejected(404);
  } catch {
    return unavailable();
  }
}
