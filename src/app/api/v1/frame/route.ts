import { after } from "next/server";
import { handleFrame } from "@/server/provider/frame";
import { getRuntime } from "@/server/runtime";

export const runtime = "nodejs";

async function frame(request: Request) {
  const { server, settings } = getRuntime();
  const response = await handleFrame(server, settings, request);
  if (request.method === "POST" && (response.ok || response.status === 303) && settings.mailer) {
    after(async () => {
      try {
        await server.deliverMail();
      } catch {
        console.error("Mail jobs unavailable");
      }
    });
  }
  return response;
}

export { frame as GET, frame as POST };
