import { frameAsset } from "@/server/provider/frame-assets";
import { requestFrameOrigin } from "@/server/provider/frame-origin";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";
export async function GET(request: Request, context: { params: Promise<{ name: string }> }) {
  if (!requestFrameOrigin(getRuntime().settings, request.headers))
    return new Response(null, { status: 404, headers: { "cache-control": "private, no-store" } });
  return frameAsset((await context.params).name);
}
