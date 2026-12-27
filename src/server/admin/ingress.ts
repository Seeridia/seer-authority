import { timingSafeEqual } from "node:crypto";
import type { Settings } from "../authority";

export function trusted(headers: Pick<Headers, "get">, name: string, secret?: string) {
  if (!secret || secret.length < 32) return false;
  const presented = Buffer.from(headers.get(name) ?? "");
  const expected = Buffer.from(secret);
  return presented.length === expected.length && timingSafeEqual(presented, expected);
}
export function isPrivate(settings: Settings, headers: Pick<Headers, "get">) {
  return trusted(headers, "x-seer-private-ingress", settings.privateIngressKey);
}
export function browserOrigin(settings: Pick<Settings, "origin">, req: Request) {
  const site = req.headers.get("sec-fetch-site");
  const origin = req.headers.get("origin");
  if (site && site !== "same-origin" && site !== "none") return false;
  return origin === settings.origin || (!origin && req.method === "GET");
}
