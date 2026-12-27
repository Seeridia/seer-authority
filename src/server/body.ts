// Enforce the limit even when the incoming request has no Content-Length.
export async function readBody(req: Request, limit: number) {
  if (!req.body || Number(req.headers.get("content-length")) > limit) return;
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let bytes = 0;
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      bytes += value.length;
      if (bytes > limit) {
        await reader.cancel();
        return;
      }
      chunks.push(value);
    }
    return Buffer.concat(chunks).toString("utf8");
  } catch {
    return;
  } finally {
    reader.releaseLock();
  }
}

export async function readJson(req: Request, limit = 4096): Promise<unknown> {
  if (req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json")
    return;
  const value = await readBody(req, limit);
  if (!value) return;
  try {
    return JSON.parse(value);
  } catch {
    return;
  }
}

// Next can represent a zero-byte DELETE/POST as a ReadableStream. Distinguish
// that from an oversized, malformed, or broken body before opening any locks.
export async function optionalObject(req: Request, limit = 8192) {
  if (!req.body)
    return Number(req.headers.get("content-length")) > limit ? undefined : { body: undefined };
  const text = await readBody(req, limit);
  if (text === "") return { body: undefined };
  if (
    !text ||
    req.headers.get("content-type")?.split(";")[0]?.trim().toLowerCase() !== "application/json"
  )
    return;
  try {
    const body: unknown = JSON.parse(text);
    if (body && typeof body === "object" && !Array.isArray(body))
      return { body: body as Record<string, unknown> };
  } catch {
    return;
  }
}
