"use client";

import { useEffect, useState } from "react";
import { emailResendIntervalMs } from "@/lib/email-code";

export function secondsLeft(deadline: number, now: number) {
  return Math.max(0, Math.ceil((deadline - now) / 1000));
}

// Keep the cooldown with the address, including a trip back to the method picker.
export function useResend(email: string) {
  const address = email.trim().toLowerCase();
  const [deadlines, setDeadlines] = useState(new Map<string, number>());
  const [now, setNow] = useState(0);
  const until = deadlines.get(address) ?? 0;
  const wait = secondsLeft(until, now);
  const active = wait > 0;
  useEffect(() => {
    if (!active) return;
    const update = () => setNow(Date.now());
    update();
    const timer = window.setInterval(update, 1000);
    document.addEventListener("visibilitychange", update);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", update);
    };
  }, [active]);
  function start() {
    const time = Date.now();
    setNow(time);
    setDeadlines((prev) => {
      const next = new Map([...prev].filter(([, expiry]) => expiry > time));
      return next.set(address, time + emailResendIntervalMs);
    });
  }
  return { wait, start };
}
