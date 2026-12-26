import { randomBytes, randomUUID } from "node:crypto";
import { and, eq } from "drizzle-orm";
import { z } from "zod";
import type { Tx } from "../access/eligibility";
import { selfEvent } from "../admin/audit";
import { account } from "../db/auth-schema";
import { flowId } from "../provider/browser-step";
import {
  consumeProof,
  cookieValue,
  currentMember,
  type Identity,
  inspectProof,
  proofCookie,
  putProof,
  reply,
  secretToken,
} from "./common";
import { githubLogin } from "./github";

export const loginContext = z.strictObject({
  flow: flowId.optional(),
  previous: z.string().nullable(),
  previousVersion: z.int().nullable(),
});
const target = z.strictObject({
  userId: z.string(),
  version: z.int(),
  method: z.enum(["password", "passkey", "email"]),
  verified: z.boolean(),
  policy: z.string().optional(),
});
const signup = loginContext.extend({
  id: flowId,
  subject: z.string().regex(/^[1-9]\d{0,19}$/),
  login: githubLogin.nullable(),
  account: target.optional(),
});
type Signup = z.infer<typeof signup>;
type Pending = { token: string; data: Signup; expiresAt: Date };
const cookie = (id: string) => `__Host-seer.signup.${id}`;
export const clearSignup = (id: string) => proofCookie(cookie(id), "");

export async function githubOwner(tx: Tx, subject: string) {
  const [row] = await tx
    .select({ id: account.id, userId: account.userId })
    .from(account)
    .where(and(eq(account.providerId, "github"), eq(account.accountId, subject)));
  return row;
}

export async function attachGithub(tx: Tx, userId: string, subject: string) {
  const rows = await tx
    .insert(account)
    .values({ id: randomUUID(), providerId: "github", accountId: subject, userId })
    .onConflictDoNothing()
    .returning({ id: account.id });
  if (!rows.length) return false;
  await selfEvent(tx, userId, "github.link");
  return true;
}

export async function sameBrowser(
  tx: Tx,
  app: Identity,
  headers: Headers,
  context: z.infer<typeof loginContext>,
) {
  if (context.previous === null)
    return context.previousVersion === null && !(await app.scoped(tx).api.getSession({ headers }));
  const prior = await currentMember(tx, app, headers);
  return (
    prior?.device.id === context.previous && prior.p.securityVersion === context.previousVersion
  );
}

// Only the tab selector is public. The host-only secret never enters the URL,
// request body or database, and moving to confirmation rotates both values.
export async function beginSignup(
  tx: Tx,
  app: Identity,
  fields: Omit<Signup, "id">,
  expiresAt = new Date(Date.now() + 300_000),
) {
  const id = randomBytes(18).toString("base64url");
  const data = signup.parse({ ...fields, id });
  const { token } = await putProof(tx, app.settings.secret, "github-signup", id, data, expiresAt);
  const result = data.account ? "check" : "unlinked";
  const seconds = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
  return reply(
    200,
    { location: `/sign-in/github?result=${result}&ticket=${id}` },
    new Headers({ "set-cookie": proofCookie(cookie(id), token, seconds) }),
  );
}

export async function pendingSignup(
  tx: Tx,
  app: Identity,
  headers: Headers,
  id: string,
): Promise<Pending | undefined> {
  const token = cookieValue(headers, cookie(id));
  if (!app.settings.github || !token || !secretToken.safeParse(token).success) return;
  const proof = await inspectProof(tx, "github-signup", token, signup);
  if (
    !proof ||
    proof.data.id !== id ||
    !(await sameBrowser(tx, app, headers, proof.data)) ||
    (await githubOwner(tx, proof.data.subject))
  )
    return;
  return { token, ...proof };
}

export async function spendSignup(tx: Tx, pending: Pending) {
  const used = await consumeProof(tx, "github-signup", pending.token, signup);
  return used?.data.id === pending.data.id;
}
