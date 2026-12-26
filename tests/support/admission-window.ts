import { z } from "zod";

export const grant = z.strictObject({
  accessId: z.string().regex(/^acc_[\w-]{8,96}$/),
  expiresAt: z.iso.datetime({ offset: true }),
  maxAgeSeconds: z.int().min(0).max(60),
});

type Use = "read" | "write" | "admin";

// Reference implementation for the two test RPs. No access or ID token is
// cached. A stale response cannot restore a superseded grant.
export function admissionWindow(
  initial: z.infer<typeof grant>,
  monotonic = () => performance.now(),
  utc = Date.now,
) {
  let generation = 0;
  let released = false;
  let validUntil = 0;
  let hardLimit = Date.parse(grant.parse(initial).expiresAt);
  function invalidate() {
    validUntil = 0;
    generation++;
    return false;
  }
  function release() {
    released = true;
    invalidate();
  }
  async function check(use: Use, lookup: () => Promise<Response>) {
    const start = monotonic();
    if (released || utc() >= hardLimit) return false;
    if (use === "read" && start < validUntil) return true;
    const request = generation;
    validUntil = 0;
    try {
      const response = await lookup();
      if (response.status === 403) release();
      if (request !== generation) return false;
      if (response.status !== 200) return invalidate();
      const current = grant.parse(await response.json());
      if (request !== generation || released) return false;
      if (
        current.accessId !== initial.accessId ||
        current.maxAgeSeconds > initial.maxAgeSeconds ||
        (use === "admin" && current.maxAgeSeconds !== 0)
      )
        return invalidate();
      hardLimit = Math.min(hardLimit, Date.parse(current.expiresAt));
      if (utc() >= hardLimit) return false;
      if (use === "read" && current.maxAgeSeconds > 0) {
        const end = start + current.maxAgeSeconds * 1000;
        if (monotonic() >= end) return false;
        validUntil = Math.max(validUntil, end);
      }
      return true;
    } catch {
      return request === generation ? invalidate() : false;
    }
  }
  return { check, release };
}
