import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ClientOptions } from "./protocol";
import { createSeerAdapter, json, sameOriginBody } from "./server";

const write = z.discriminatedUnion("action", [
  z.strictObject({ action: z.literal("bookmark"), saved: z.boolean(), key: z.string() }),
  z.strictObject({
    action: z.literal("reply"),
    text: z.string().trim().min(1).max(1000),
    key: z.string(),
  }),
  z.strictObject({
    action: z.literal("note"),
    text: z.string().trim().min(1).max(2000),
    key: z.string(),
  }),
  z.strictObject({ action: z.literal("read"), key: z.string() }),
]);

export type Reply = { id: string; author: string; text: string };
export type Reading = { saved: boolean; note: string | null };
export type SiteData = Reading & { replies: Reply[] };

// A single article in the local demonstration. Replace these collections with the
// host's own data store, preserving (issuer, subject) as the owner, never email.
export async function createBlog(options: ClientOptions) {
  const adapter = await createSeerAdapter({
    ...options,
    destinations: {
      article: "/",
      discussion: "/discussion",
      button: "/button",
    },
  });
  const replies: Reply[] = [];
  const readers = new Map<string, Reading>();

  async function article(req: Request) {
    const body = await sameOriginBody(req, options.origin).catch(() => undefined);
    if (!body) return json({ error: "invalid" }, 403);
    const parsed = write.safeParse(body);
    if (!parsed.success) return json({ error: "invalid" }, 400);
    const input = parsed.data;
    const viewer = await adapter.viewer(req);
    // A tab left open during an account switch must never write under the new signature.
    if (!viewer || viewer.profile.key !== input.key) return json({ error: "expired" }, 401);
    const id = JSON.stringify([viewer.issuer, viewer.subject]);
    const reading = readers.get(id) ?? { saved: false, note: null };
    if (input.action === "bookmark") reading.saved = input.saved;
    if (input.action === "note") {
      if (reading.note !== null) return json({ error: "already_submitted" }, 409);
      reading.note = input.text;
    }
    if (input.action === "reply") {
      if (replies.length >= 500) return json({ error: "full" }, 429);
      replies.push({ id: randomUUID(), author: viewer.profile.name, text: input.text });
    }
    if (input.action !== "read") readers.set(id, reading);
    return json({ ...reading, replies });
  }

  return async function handle(req: Request) {
    const auth = await adapter.handle(req);
    if (auth) return auth;
    const path = new URL(req.url).pathname;
    if (path === "/blog/thread" && req.method === "GET") return json({ replies });
    if (path === "/blog/article")
      return article(req).catch(() => json({ error: "unavailable" }, 503));
    return null;
  };
}
