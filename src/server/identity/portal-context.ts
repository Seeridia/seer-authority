import { type Device, keyed } from "./common";

export function portalContext(secret: string, { member, device }: Device) {
  return keyed(secret, JSON.stringify(["portal", member.id, device.id]));
}
