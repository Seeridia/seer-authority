import { verifyOAuthQueryParams } from "@better-auth/oauth-provider";
import { symmetricDecrypt, symmetricEncrypt } from "better-auth/crypto";
import { and, eq, gt, inArray, lte } from "drizzle-orm";
import { z } from "zod";
import type { Database } from "../db";
import { browserStep } from "../db/schema";
import { digest } from "./request";

export const flowId = z.string().regex(/^[\w-]{24}$/);
const envelope = z.strictObject({
  id: flowId,
  query: z.string(),
  choose: z.boolean().optional(),
  method: z
    .string()
    .regex(/^[a-z][a-z0-9-]{0,31}$/)
    .optional(),
  stage: z.enum(["login", "consent", "totp"]),
  ticket: z.string().optional(),
  snapshot: z.strictObject({ userId: z.string(), version: z.string() }).optional(),
});

export type Flow = z.infer<typeof envelope>;
const name = (id: string) => `__Host-seer.flow.${id}`;
const attributes = "; Secure; HttpOnly; Path=/; SameSite=Lax";
export const closeStep = (id: string) => `${name(id)}=${attributes}; Max-Age=0`;

export async function forgetPreviousSteps(db: Database, headers: Headers, keepId?: string) {
  const hashes: string[] = [];
  for (const cookie of headers.get("cookie")?.split(/;\s*/) ?? []) {
    if (keepId && cookie.startsWith(`${name(keepId)}=`)) continue;
    const match = cookie.match(/^__Host-seer\.flow\.[\w-]{24}=([\w-]{1,3800})$/);
    if (match?.[1]) hashes.push(digest(match[1]));
  }
  if (hashes.length) await db.delete(browserStep).where(inArray(browserStep.keyHash, hashes));
}

export async function saveStep(db: Database, secret: string, flow: Flow, advance: boolean) {
  if (!(await verifyOAuthQueryParams(flow.query, secret))) return;
  const expiresAt = new Date(Number(new URLSearchParams(flow.query).get("exp")) * 1000);
  if (!Number.isFinite(expiresAt.getTime()) || expiresAt.getTime() <= Date.now()) return;
  const sealed = await symmetricEncrypt({ key: secret, data: JSON.stringify(flow) });
  // The pinned Better Auth encryption helper returns hex. Use base64url on
  // the wire to keep two simultaneous tabs below common cookie limits.
  if (!/^(?:[0-9a-f]{2})+$/.test(sealed)) return;
  const key = Buffer.from(sealed, "hex").toString("base64url");
  if (key.length > 3800) return;
  await db.delete(browserStep).where(lte(browserStep.expiresAt, new Date()));
  const next = { keyHash: digest(key), expiresAt, claimed: false };
  if (advance) {
    const saved = await db
      .update(browserStep)
      .set(next)
      .where(
        and(
          eq(browserStep.id, flow.id),
          eq(browserStep.claimed, true),
          gt(browserStep.expiresAt, new Date()),
        ),
      )
      .returning({ id: browserStep.id });
    if (!saved.length) return;
  } else await db.insert(browserStep).values({ id: flow.id, ...next });
  const seconds = Math.max(1, Math.ceil((expiresAt.getTime() - Date.now()) / 1000));
  return `${name(flow.id)}=${key}${attributes}; Max-Age=${seconds}`;
}

export async function readStep(db: Database, secret: string, headers: Headers, id: string) {
  if (!flowId.safeParse(id).success) return;
  const prefix = `${name(id)}=`;
  const key = headers
    .get("cookie")
    ?.split(/;\s*/)
    .find((c) => c.startsWith(prefix))
    ?.slice(prefix.length);
  if (!key || !/^[\w-]{1,3800}$/.test(key)) return;
  const match = (claimed = false) =>
    and(
      eq(browserStep.claimed, claimed),
      eq(browserStep.id, id),
      eq(browserStep.keyHash, digest(key)),
      gt(browserStep.expiresAt, new Date()),
    );
  const [row] = await db.select().from(browserStep).where(match());
  if (!row) return;
  try {
    const decoded = await symmetricDecrypt({
      key: secret,
      data: Buffer.from(key, "base64url").toString("hex"),
    });
    const flow = envelope.parse(JSON.parse(decoded));
    if (flow.id !== id || !(await verifyOAuthQueryParams(flow.query, secret))) return;
    return {
      flow,
      expiresAt: row.expiresAt,
      async claim() {
        const used = await db
          .update(browserStep)
          .set({ claimed: true })
          .where(match())
          .returning({ id: browserStep.id });
        return used.length === 1;
      },
      async finish() {
        await db.delete(browserStep).where(match(true));
      },
      // A handled credential error may be retried, but never extend the signed
      // deadline or overwrite a step already advanced by another request.
      async retry() {
        await db.update(browserStep).set({ claimed: false }).where(match(true));
      },
    };
  } catch {
    return;
  }
}
