import { z } from "zod";

const amount = z.int().nonnegative();
const counter = z.strictObject({
  requests: amount,
  rejected: amount,
  errors: amount,
  milliseconds: amount,
  overOneSecond: amount,
});
const stage = z.enum([
  "check",
  "admission",
  "token",
  "callback",
  "login",
  "identity",
  "authorize",
  "provider",
  "admin",
  "account",
  "notices",
]);
export const observation = z.strictObject({
  startedAt: z.iso.datetime(),
  requests: z.partialRecord(stage, counter),
  queues: z.strictObject({
    deliveryFailed: amount,
    deliveryPending: amount,
    deliveryAgeSeconds: z.int(),
    credentialsUnknown: amount,
    credentialsExpired: amount,
    mailUnknownDay: amount,
    mailPending: amount,
    mailAgeSeconds: z.int(),
  }),
  process: z.strictObject({
    rssBytes: amount,
    cpu: z.strictObject({ user: amount, system: amount }),
    peakWaiting: amount,
  }),
  pool: z.strictObject({ connected: amount, idle: amount, waiting: amount }),
});
export const externalSignals = z.strictObject({
  observedAt: z.iso.datetime(),
  backupAt: z.iso.datetime(),
  negativeAccessDenied: z.boolean(),
  collectionHealthy: z.boolean(),
  independentlyRecoverable: z.boolean(),
  githubAvailable: z.boolean().optional(),
  connections: z
    .record(
      z.string().regex(/^[a-z][a-z0-9-]{0,31}$/),
      z.enum(["unconfigured", "disabled", "healthy", "unavailable"]),
    )
    .optional(),
  smtpAvailable: z.boolean(),
});
type Observation = z.infer<typeof observation>;
export type Signals = z.infer<typeof externalSignals>;
export function evaluate(
  current: Observation,
  previous?: Observation,
  external?: Signals,
  now = Date.now(),
) {
  const critical: string[] = [],
    warnings: string[] = [];
  const q = current.queues;
  if (q.deliveryFailed || q.deliveryAgeSeconds >= 60) critical.push("revocation_lag");
  if (q.credentialsUnknown || q.credentialsExpired) warnings.push("delivery_investigation");
  if (q.mailAgeSeconds >= 120 || q.mailUnknownDay) warnings.push("mail_delivery");
  if (current.pool.waiting) warnings.push("pool_waiting");
  if (!previous || current.startedAt !== previous.startedAt) warnings.push("baseline_required");
  else
    for (const name of stage.options) {
      const count = current.requests[name],
        start = previous.requests[name];
      if (!count) continue;
      const n = count.requests - (start?.requests ?? 0);
      const errors = count.errors - (start?.errors ?? 0);
      const slow = count.overOneSecond - (start?.overOneSecond ?? 0);
      if (n < 0 || errors < 0 || slow < 0) {
        warnings.push("baseline_required");
        break;
      }
      if ((name === "check" || name === "admission") && errors > 0)
        critical.push("access_unavailable");
      else if (errors >= 3 && errors / Math.max(n, 1) >= 0.02) critical.push(`${name}_errors`);
      else if (errors > 0) warnings.push(`${name}_transient`);
      if (n >= 10 && slow / n > 0.05) warnings.push(`${name}_slow`);
    }
  if (
    !external ||
    now - Date.parse(external.observedAt) > 300000 ||
    Date.parse(external.observedAt) > now + 30000
  )
    critical.push("external_signals_missing");
  else {
    const age = now - Date.parse(external.backupAt);
    if (age < 0 || age > 86400000) critical.push("backup_stale");
    if (!external.negativeAccessDenied) critical.push("authorization_violation");
    if (!external.collectionHealthy) critical.push("collection_unavailable");
    if (!external.independentlyRecoverable) critical.push("recovery_unavailable");
    if (external.githubAvailable === false && !external.connections?.github)
      warnings.push("github_unavailable");
    for (const [name, status] of Object.entries(external.connections ?? {}))
      if (status === "unavailable") warnings.push(name + "_unavailable");
    if (!external.smtpAvailable) warnings.push("smtp_unavailable");
  }
  return { critical: [...new Set(critical)], warnings: [...new Set(warnings)] };
}
