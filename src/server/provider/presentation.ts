import { currentTransaction } from "../access/transaction";
import type { createAuthority } from "../authority";
import { isPlaceholderEmail } from "../identity/address";
import { readStep } from "./browser-step";
import { signedFields, validateRequest } from "./request";

export async function describeStep(
  server: ReturnType<typeof createAuthority>,
  secret: string,
  headers: Headers,
  id: string,
) {
  const step = await readStep(server.db, secret, headers, id);
  if (!step) return;
  const { flow } = step;
  const fields = signedFields(new URLSearchParams(flow.query));
  const client = await validateRequest(
    server.db,
    new URLSearchParams(fields),
    server.privateRequest(headers),
    server.catalog,
  );
  if (!client) return;
  let identity: { name: string; username: string | null; email: string | null } | undefined;
  if (flow.stage === "consent" || (flow.stage === "totp" && !flow.ticket)) {
    const session = await server.auth.api.getSession({ headers });
    if (!session) return;
    const current = await server.db.transaction((tx) =>
      currentTransaction(
        tx,
        { userId: session.user.id, sessionId: session.session.id, clientId: fields.client_id },
        { id, query: fields, nonce: fields.nonce },
        undefined,
        server.catalog,
      ),
    );
    if (current?.flow.state !== (flow.stage === "consent" ? "verified" : "pending")) return;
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
    name: client.name,
    host: client.host,
    identity,
    choose: !!flow.choose,
    method: flow.method,
    scopes: fields.scope.split(" "),
    expiresAt: step.expiresAt.getTime(),
  };
}
export type DisplayStep = NonNullable<Awaited<ReturnType<typeof describeStep>>>;
