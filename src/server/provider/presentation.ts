import { and, eq } from "drizzle-orm";
import { reference } from "../access/eligibility";
import { currentTransaction } from "../access/transaction";
import type { createAuthority, Settings } from "../authority";
import { oauthConsent } from "../db/auth-schema";
import { isPlaceholderEmail } from "../identity/address";
import { connectionSettings } from "../identity/connection-policy";
import { readStep } from "./browser-step";
import { signedFields, validateRequest } from "./request";

export async function describeStep(
  server: ReturnType<typeof createAuthority>,
  settings: Settings,
  headers: Headers,
  id: string,
  requiredCallback?: string,
) {
  const step = await readStep(server.db, settings.secret, headers, id);
  if (!step) return;
  const { flow } = step;
  const fields = signedFields(new URLSearchParams(flow.query));
  if (requiredCallback && fields.redirect_uri !== requiredCallback) return;
  const client = await validateRequest(
    server.db,
    new URLSearchParams(fields),
    server.privateRequest(headers),
    server.catalog,
  );
  if (!client) return;
  let scopes = fields.scope.split(" ");
  const requested = scopes;
  let identity: { name: string; username: string | null; email: string | null } | undefined;
  if (flow.stage === "consent" || (flow.stage === "totp" && !flow.ticket)) {
    const session = await server.auth.api.getSession({ headers });
    if (!session) return;
    // The API runtime is shared across route bundles. Set the context in
    // the same bundle as currentTransaction, including during server rendering.
    const current = await connectionSettings.run(settings, () =>
      server.db.transaction((tx) =>
        currentTransaction(
          tx,
          { userId: session.user.id, sessionId: session.session.id, clientId: fields.client_id },
          { id, query: fields, nonce: fields.nonce },
          undefined,
          server.catalog,
        ),
      ),
    );
    if (current?.flow.state !== (flow.stage === "consent" ? "verified" : "pending")) return;
    if (flow.stage === "consent") {
      const approved = await server.db
        .select({ scopes: oauthConsent.scopes })
        .from(oauthConsent)
        .where(
          and(
            eq(oauthConsent.userId, session.user.id),
            eq(oauthConsent.clientId, fields.client_id),
            eq(oauthConsent.referenceId, reference(current.flow)),
          ),
        );
      scopes = scopes.filter((scope) => !approved.some((grant) => grant.scopes.includes(scope)));
    }
    const { user } = session;
    const [local, domain] = user.email.split("@");
    identity = {
      name: user.name,
      username: user.username ?? null,
      email:
        user.emailVerified && !isPlaceholderEmail(user.email) ? `${local?.[0]}•••@${domain}` : null,
    };
  }
  // Only this presentation model is meant for rendering. Never send the
  // provider query, challenge ticket, raw session or adapter rows to React.
  return {
    id,
    stage: flow.stage,
    clientId: fields.client_id,
    name: client.name,
    host: client.host,
    iconPixels: client.iconPixels,
    identity,
    choose: !!flow.choose,
    method: flow.method,
    scopes,
    shared: requested.filter((s) => !scopes.includes(s)),
    expiresAt: step.expiresAt.getTime(),
  };
}
export type DisplayStep = NonNullable<Awaited<ReturnType<typeof describeStep>>>;
