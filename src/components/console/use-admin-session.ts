"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { ApiIssue, api } from "@/components/workspace";
import type { Admin } from "./model";

type EndSession = (reason: string) => void;

export function useAdminSession(actor: Admin, end: EndSession) {
  const [verifiedAt, setVerification] = useState(actor.verifiedAt);
  const [interrupted, interrupt] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const pending = useRef<AbortController | null>(null);
  const unavailable = useRef(false);
  const fail = useCallback(
    (error: unknown) => {
      if (error instanceof ApiIssue && (error.status === 401 || error.status === 403)) {
        end(error.detail.code);
        return;
      }
      // Drop the protected tree (including open dialogs and one-time reveals)
      // until a fresh check confirms the original principal and form binding.
      unavailable.current = true;
      interrupt(true);
    },
    [end],
  );

  const check = useCallback(
    async (manual = false) => {
      if (!manual && unavailable.current) return;
      pending.current?.abort();
      const request = new AbortController();
      pending.current = request;
      if (manual) setRetrying(true);
      try {
        const session = await api<Admin>("admin/session", { signal: request.signal });
        if (request.signal.aborted || (!manual && unavailable.current)) return;
        if (
          session.formContext !== actor.formContext ||
          session.userId !== actor.userId ||
          session.expiresAt !== actor.expiresAt
        ) {
          end("admin_session_changed");
          return;
        }
        setVerification(session.verifiedAt);
        unavailable.current = false;
        interrupt(false);
      } catch (error) {
        if (!request.signal.aborted) fail(error);
      } finally {
        if (!request.signal.aborted && manual) setRetrying(false);
      }
    },
    [actor, end, fail],
  );

  useEffect(() => {
    let last = Date.now();
    let timer: ReturnType<typeof setTimeout>;
    const requests = new AbortController();
    const reset = () => {
      clearTimeout(timer);
      timer = setTimeout(
        () => end("login_required"),
        Math.max(0, Math.min(Date.parse(actor.expiresAt) - Date.now(), 30 * 60_000)),
      );
    };
    const active = async (event: Event) => {
      if (unavailable.current || !event.isTrusted || document.hidden || Date.now() - last < 60_000)
        return;
      last = Date.now();
      try {
        await api("admin/session/activity", { method: "POST", signal: requests.signal });
        if (!requests.signal.aborted) reset();
      } catch (error) {
        if (!requests.signal.aborted) fail(error);
      }
    };
    const visible = () => {
      if (!document.hidden) void check();
    };
    const poll = setInterval(() => void check(), 60_000);
    reset();
    document.addEventListener("visibilitychange", visible);
    document.addEventListener("pointerdown", active);
    document.addEventListener("keydown", active);
    return () => {
      requests.abort();
      pending.current?.abort();
      clearInterval(poll);
      clearTimeout(timer);
      document.removeEventListener("visibilitychange", visible);
      document.removeEventListener("pointerdown", active);
      document.removeEventListener("keydown", active);
    };
  }, [actor, check, end, fail]);
  return { verifiedAt, interrupted, retrying, check };
}
