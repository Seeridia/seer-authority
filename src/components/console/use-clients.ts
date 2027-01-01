"use client";

import { useEffect, useState } from "react";
import { useResource } from "@/components/workspace";
import type { Apps, Client } from "./model";

// A pending approval can expire while its receipt is open. Advance the whole
// view together without re-fetching or replacing an in-progress form.
function useApprovals(items: Client[]) {
  const [now, setNow] = useState(Date.now);
  let next = Infinity;
  const current = items.map((item): Client => {
    if (!item.approvalExpiresAt || item.credentialIssue === "approval_expired") return item;
    const expires = Date.parse(item.approvalExpiresAt);
    if (expires <= now) return { ...item, credentialIssue: "approval_expired" };
    next = Math.min(next, expires);
    return item;
  });
  useEffect(() => {
    if (next === Infinity) return;
    const timer = setTimeout(() => setNow(Math.max(next, Date.now())), next - Date.now());
    return () => clearTimeout(timer);
  }, [next]);
  return current;
}

export function useClients(path: string | null, revision: number) {
  const { data, ...request } = useResource<Apps>(path, revision);
  const items = useApprovals(data?.items ?? []);
  return { ...request, data: data && { ...data, items } };
}

export function useClient(path: string | null, revision: number) {
  const { data, ...request } = useResource<Client>(path, revision);
  const [item] = useApprovals(data ? [data] : []);
  return { ...request, data: item };
}
