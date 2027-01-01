"use client";

import { useResource } from "@/components/workspace";
import type { Device } from "./sections";

export function useSessions() {
  const resource = useResource<{ items: Device[] }>("me/sessions");
  // The endpoint returns active sessions in descending order of sign-in.
  const items = resource.data?.items ?? [];
  const current = items.find((device) => device.current);
  const others = items.filter((device) => !device.current);
  const latest = others.find((device) => Date.parse(device.createdAt) > Date.now() - 86_400_000);
  return { resource, current, others, latest };
}

export function deviceIcon(label: string) {
  if (/iOS|Android/.test(label)) return "phone";
  return label.includes("Windows") ? "monitor" : "laptop";
}
