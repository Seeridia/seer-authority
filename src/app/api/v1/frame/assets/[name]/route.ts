import { frameAsset } from "@/server/provider/frame-assets";

export const runtime = "nodejs";
export async function GET(_request: Request, context: { params: Promise<{ name: string }> }) {
  return frameAsset((await context.params).name);
}
