export type EmailStage =
  | { name: "entry" }
  | { name: "code"; ticket: string; code: string; resent: boolean; expired?: boolean }
  | { name: "signup"; ticket: string; expired?: boolean }
  | { name: "created"; destination: string; username?: string };

export type EmailAction = "start" | "verify" | "create" | "cancel";

// The code belongs to exactly one ticket. Never transfer a previous code or
// a verified mailbox to a new request, including a resend to the same address.
export function nextEmailStage(
  stage: EmailStage,
  action: EmailAction,
  data: { ticket?: unknown; location?: unknown; signup?: unknown },
  loginOnly: boolean,
  username?: string,
): EmailStage | { name: "redirect"; destination: string } | undefined {
  if (action === "cancel") return { name: "entry" };
  if (action === "start" && (stage.name === "entry" || stage.name === "code")) {
    if (typeof data.ticket === "string" && data.ticket)
      return { name: "code", ticket: data.ticket, code: "", resent: stage.name === "code" };
  }
  if (action === "verify" && stage.name === "code" && !stage.expired) {
    if (typeof data.location === "string") return { name: "redirect", destination: data.location };
    if (!loginOnly && data.signup === true) return { name: "signup", ticket: stage.ticket };
  }
  if (
    action === "create" &&
    stage.name === "signup" &&
    !stage.expired &&
    !loginOnly &&
    typeof data.location === "string"
  )
    return {
      name: "created",
      destination: data.location,
      username: username?.trim().toLowerCase(),
    };
}
