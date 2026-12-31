import { randomBytes, randomUUID } from "node:crypto";
import { and, eq, gt, isNull } from "drizzle-orm";
import { createLocalJWKSet, errors, type JSONWebKeySet, jwtVerify } from "jose";
import { z } from "zod";
import { sessionMinutes } from "../../lib/policy";
import type { Catalog } from "../admin/catalog";
import { readJson } from "../body";
import type { Database } from "../db";
import { admission, pending, serviceBinding } from "../db/schema";
import { digest } from "../provider/request";
import { eligible, reference, type Tx } from "./eligibility";
import { notices } from "./notices";
import { currentTransaction } from "./transaction";

const tokenBody = z.strictObject({ idToken: z.string().min(1).max(16384) });
const lookupBody = z.strictObject({ accessId: z.string().regex(/^acc_[\w-]{8,96}$/) });
const privateHeaders = { "Cache-Control": "private, no-store" };

function reject(status: number, code: string) {
  return Response.json({ code, requestId: randomUUID() }, { status, headers: privateHeaders });
}
const deny = () => reject(403, "access_denied");
const unauthorized = () => reject(401, "service_unauthorized");
type Service = typeof serviceBinding.$inferSelect;
const released = () => new Response(null, { status: 204, headers: privateHeaders });

function allowed(status: 201 | 200, row: typeof admission.$inferSelect, reader: boolean) {
  return Response.json(
    {
      accessId: row.id,
      expiresAt: row.expiresAt.toISOString(),
      maxAgeSeconds: reader ? 60 : 0,
    },
    { status, headers: privateHeaders },
  );
}

export async function verifyIdentity(
  token: string,
  keys: JSONWebKeySet,
  issuer: string,
  audience: string,
  now: Date,
) {
  const { payload } = await jwtVerify(token, createLocalJWKSet(keys), {
    algorithms: ["RS256"],
    issuer,
    audience,
    currentDate: now,
    maxTokenAge: 300,
    requiredClaims: ["exp", "iat", "sub", "sid", "nonce"],
  });
  if (
    payload.aud !== audience ||
    typeof payload.exp !== "number" ||
    typeof payload.iat !== "number" ||
    (payload.azp !== undefined && payload.azp !== audience) ||
    typeof payload.sub !== "string" ||
    typeof payload.sid !== "string" ||
    typeof payload.nonce !== "string" ||
    !payload.sid ||
    !payload.nonce ||
    !payload.sub
  )
    return;
  return {
    userId: payload.sub,
    sessionId: payload.sid,
    clientId: audience,
    nonce: payload.nonce,
    validUntil: Math.min(payload.exp, payload.iat + 300) * 1000,
  };
}

export function accessEndpoint(
  db: Database,
  issuer: string,
  jwks: () => Promise<JSONWebKeySet>,
  clock = () => new Date(),
  apps: Catalog = {},
) {
  // Do not hold a pool connection while reading the body or resolving the key.
  // Bind the service again in the decision transaction and check the deadline
  // after the remaining locks, including concurrent release or account changes.
  async function lockService(tx: Tx, service: Service) {
    const [binding] = await tx
      .select()
      .from(serviceBinding)
      .where(
        and(
          eq(serviceBinding.keyHash, service.keyHash),
          eq(serviceBinding.clientId, service.clientId),
          eq(serviceBinding.disabled, false),
        ),
      )
      .for("share");
    if (binding && binding.expiresAt > clock()) return binding;
  }
  async function exchange(service: Service, token: string) {
    const { clientId } = service;
    const identity = await verifyIdentity(token, await jwks(), issuer, clientId, clock());
    if (!identity) return deny();
    return db.transaction(async (tx) => {
      const binding = await lockService(tx, service);
      if (!binding) return unauthorized();
      const current = await currentTransaction(
        tx,
        identity,
        { nonce: identity.nonce },
        clock,
        apps,
      );
      if (binding.expiresAt <= clock()) return unauthorized();
      if (!current || identity.validUntil <= current.now.getTime()) return deny();
      const { access, flow, now } = current;
      if (flow.state === "admitted") return reject(409, "login_used");
      if (flow.state !== "redeemed") return deny();
      const reader =
        access.purpose === "reader" && !access.proofRequired && !access.privateRequired;
      // Check alone is not proof of human activity. P0 caps management records
      // at the idle limit instead of extending them on background polling.
      const lifetime = sessionMinutes(access.minutes, reader) * 60_000;
      const [row] = await tx
        .insert(admission)
        .values({
          id: `acc_${randomBytes(24).toString("base64url")}`,
          transactionId: flow.id,
          startedAt: now,
          expiresAt: new Date(
            Math.min(access.sessionExpiresAt.getTime(), now.getTime() + lifetime),
          ),
        })
        .returning();
      if (!row) throw new Error("Admission unavailable");
      await tx.update(pending).set({ state: "admitted" }).where(eq(pending.id, flow.id));
      return allowed(201, row, reader);
    });
  }

  async function inspect(service: Service, accessId: string, release: boolean) {
    const { clientId } = service;
    return db.transaction(async (tx) => {
      const binding = await lockService(tx, service);
      if (!binding) return unauthorized();
      const [owner] = await tx
        .select({ userId: pending.userId, sessionId: pending.sessionId })
        .from(admission)
        .innerJoin(pending, eq(admission.transactionId, pending.id))
        .where(and(eq(admission.id, accessId), eq(pending.clientId, clientId)));
      if (release) {
        if (owner)
          await tx
            .update(admission)
            .set({ releasedAt: clock() })
            .where(and(eq(admission.id, accessId), isNull(admission.releasedAt)));
        return released();
      }
      if (!owner) return deny();
      const access = await eligible(tx, { ...owner, clientId }, clock, apps, "granted");
      if (!access) return deny();
      const [row] = await tx
        .select({ record: admission, flow: pending })
        .from(admission)
        .innerJoin(pending, eq(admission.transactionId, pending.id))
        .where(
          and(
            eq(admission.id, accessId),
            eq(pending.clientId, clientId),
            eq(pending.state, "admitted"),
            isNull(admission.releasedAt),
          ),
        )
        .for("share");
      const now = clock();
      if (binding.expiresAt <= now) return unauthorized();
      if (
        !row ||
        reference(row.flow) !== reference(access) ||
        row.record.expiresAt <= now ||
        access.sessionExpiresAt <= now
      )
        return deny();
      return allowed(
        200,
        {
          ...row.record,
          expiresAt: new Date(
            Math.min(row.record.expiresAt.getTime(), access.sessionExpiresAt.getTime()),
          ),
        },
        access.purpose === "reader" && !access.proofRequired && !access.privateRequired,
      );
    });
  }

  return async (req: Request) => {
    const path = new URL(req.url).pathname;
    if (
      req.method !== "POST" ||
      !/^\/internal\/v1\/access\/(exchange|release|check|notices)$/.test(path)
    )
      return new Response(null, { status: 404 });
    if (req.headers.has("origin")) return deny();
    const key = req.headers.get("authorization")?.match(/^Bearer ([\w-]{32,128})$/)?.[1];
    if (!key) return unauthorized();
    try {
      const [service] = await db
        .select()
        .from(serviceBinding)
        .where(
          and(
            eq(serviceBinding.keyHash, digest(key)),
            eq(serviceBinding.disabled, false),
            gt(serviceBinding.expiresAt, clock()),
          ),
        );
      if (!service) return unauthorized();
      const data = await readJson(req, 17_000);
      if (path.endsWith("/notices"))
        return await db.transaction(async (tx) => {
          const serviceRow = await lockService(tx, service);
          return serviceRow ? notices(tx, serviceRow.clientId, data, clock()) : unauthorized();
        });
      if (path.endsWith("/exchange")) {
        const input = tokenBody.safeParse(data);
        if (!input.success) return reject(400, "invalid_request");
        return await exchange(service, input.data.idToken);
      }
      const input = lookupBody.safeParse(data);
      if (!input.success) return reject(400, "invalid_request");
      return await inspect(service, input.data.accessId, path.endsWith("/release"));
    } catch (error) {
      if (error instanceof errors.JOSEError) return deny();
      return reject(503, "unavailable");
    }
  };
}
