import type { IncomingMessage, ServerResponse } from "node:http";
import { Readable } from "node:stream";

type Handler = (request: Request) => Promise<Response | null>;

// The externally visible origin is configuration, never a forwarded header.
export function nodeHandler(origin: string, handle: Handler) {
  const host = new URL(origin).host;
  return async (req: IncomingMessage, res: ServerResponse) => {
    if (req.headers.host !== host || !req.url?.startsWith("/") || req.url.startsWith("//")) {
      res.writeHead(421).end();
      return;
    }
    try {
      const headers = new Headers();
      for (const [key, values] of Object.entries(req.headersDistinct)) {
        for (const value of values ?? []) headers.append(key, value);
      }
      const request = new Request(origin + req.url, {
        method: req.method,
        headers,
        ...(req.method === "POST"
          ? { body: Readable.toWeb(req) as ReadableStream<Uint8Array>, duplex: "half" as const }
          : {}),
      });
      const result = await handle(request);
      if (!result) {
        res.writeHead(404).end();
        return;
      }
      for (const [name, value] of result.headers)
        if (name !== "set-cookie") res.setHeader(name, value);
      for (const cookie of result.headers.getSetCookie()) res.appendHeader("set-cookie", cookie);
      res.writeHead(result.status);
      res.end(new Uint8Array(await result.arrayBuffer()));
    } catch {
      if (!res.headersSent) res.writeHead(503, { "cache-control": "no-store" });
      res.end();
    }
  };
}
