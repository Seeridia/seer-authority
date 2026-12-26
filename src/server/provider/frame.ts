import type { createAuthority, Settings } from "../authority";
import { embeddedFrame } from "./frame-embedded";

type Authority = ReturnType<typeof createAuthority>;
export async function handleFrame(server: Authority, settings: Settings, req: Request) {
  try {
    return await embeddedFrame(server, settings, req);
  } catch {
    return new Response(null, {
      status: 503,
      headers: {
        "cache-control": "no-store",
        "content-security-policy": "default-src 'none'; frame-ancestors 'none'",
      },
    });
  }
}
