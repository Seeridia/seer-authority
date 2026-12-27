import { eq } from "drizzle-orm";
import type { Tx } from "../access/eligibility";
import { referenceId } from "../admin/audit";

import { portalEvent, portalPreference } from "../db/portal-schema";
import { cookieValue, type Identity, keyed, type Member, proofCookie } from "./common";
import { enqueue } from "./outbox";

// Device labels are informational. Never use a browser's claims for access.
export function deviceLabel(agent: string | null) {
  const text = agent?.slice(0, 512) ?? "";
  return (
    [browsers, systems]
      .map((list) => list.find(([pattern]) => pattern.test(text))?.[1])
      .filter(Boolean)
      .join(" · ") || "未知设备"
  );
}

export async function eventDevice(
  tx: Tx,
  userId: string,
  agent: string | null,
  requestId = referenceId(),
) {
  await tx.insert(portalEvent).values({ requestId, userId, device: deviceLabel(agent) });
  return requestId;
}

// Use the same request id for the audit row so that deleting a session
// does not change the device shown for that historical login.
export type LoginMethod = "github" | "email" | "passkey" | "password";
export const preferenceCookie = (method: LoginMethod | "") =>
  `__Host-seer.preference=${method}; Path=/; Secure; HttpOnly; SameSite=Lax; Max-Age=${method ? 2592000 : 0}`;
export function loginPreference(headers: Headers) {
  const method = cookieValue(headers, "__Host-seer.preference");
  return method === "github" || method === "email" || method === "passkey" || method === "password"
    ? method
    : undefined;
}
export async function portalLogin(
  tx: Tx,
  app: Identity,
  actor: Member,
  headers: Headers,
  response: Headers,
  method: LoginMethod = "password",
) {
  // Convenience only. No account identifier, login hint or authentication proof.
  response.append("set-cookie", preferenceCookie(method));
  const { member, p } = actor;
  const agent = headers.get("user-agent");
  const requestId = await eventDevice(tx, member.id, agent);
  if (!member.emailVerified || !app.settings.mailer) return requestId;
  const [preference] = await tx
    .select({ on: portalPreference.loginAlerts })
    .from(portalPreference)
    .where(eq(portalPreference.userId, member.id));
  if (!preference?.on) return requestId;
  // Notification deduplication only. This cookie never proves identity.
  // A different browser with an identical user agent must still trigger mail.
  const cookie = "__Host-seer.login-notice";
  const tag = keyed(
    app.settings.secret,
    JSON.stringify([cookie, member.id, p.securityVersion, deviceLabel(agent)]),
  );
  if (cookieValue(headers, cookie) !== tag) {
    await enqueue(tx, app.settings.secret, {
      kind: "new-login",
      to: member.email,
      device: deviceLabel(agent),
      at: new Date().toISOString(),
    });
    response.append("set-cookie", proofCookie(cookie, tag, 30 * 86400));
  }
  return requestId;
}

const browsers = [
  [/Edg(?:e|A|iOS)?\//i, "Edge"],
  [/Firefox\/|FxiOS\//i, "Firefox"],
  [/OPR\//i, "Opera"],
  [/Chrome\/|CriOS\//i, "Chrome"],
  [/Version\/.+Safari\//i, "Safari"],
] as const;
const systems = [
  [/iPhone|iPad|iPod/i, "iOS"],
  [/Android/i, "Android"],
  [/Windows/i, "Windows"],
  [/Macintosh/i, "macOS"],
  [/CrOS/i, "ChromeOS"],
  [/Linux/i, "Linux"],
] as const;
