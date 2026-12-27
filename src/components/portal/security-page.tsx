import { redirect } from "next/navigation";
import { configureIdentity } from "@/server/authority";
import { lockMember } from "@/server/identity/common";
import { listDevices } from "@/server/identity/devices";
import { listPasskeys } from "@/server/identity/passkeys";
import { getRuntime } from "@/server/runtime";

// The profile endpoint exposes only a count. Resolve the opaque credential
// references for this page after rechecking the session against the database.
async function securityForSession(headers: Headers, check: boolean) {
  const { server, settings } = getRuntime();
  const login = await server.auth.api.getSession({ headers });
  if (!login) return;
  return server.db.transaction(async (tx) => {
    if (!(await lockMember(tx, login.user.id))) return;
    const sessions = await listDevices(tx, settings.secret, login.user.id, login.session.id);
    if (!sessions.some((device) => device.current)) return;
    const remaining =
      check && login.user.twoFactorEnabled
        ? await configureIdentity(tx, settings, undefined, true)
            .api.viewBackupCodes({ body: { userId: login.user.id } })
            .then(({ backupCodes }) => backupCodes.length)
            .catch(() => undefined)
        : undefined;
    return {
      remaining,
      devices: sessions.length,
      keys: await listPasskeys(tx, settings.secret, login.user.id),
    };
  });
}

export async function loadSecurity(headers: Headers, check = false) {
  let info: Awaited<ReturnType<typeof securityForSession>>;
  try {
    info = await securityForSession(headers, check);
  } catch {
    return null;
  }
  if (!info) redirect("/sign-in");
  return info;
}
