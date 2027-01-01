import { keyed } from "./common";

export function portalContext(
  secret: string,
  { member, device }: { member: { id: string }; device: { id: string } },
) {
  return keyed(secret, JSON.stringify(["portal", member.id, device.id]));
}
