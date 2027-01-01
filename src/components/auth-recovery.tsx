"use client";

import { usePathname } from "next/navigation";
import { createContext, type ReactNode, useContext, useEffect, useState } from "react";

type Account = { flow?: string; identifier: string };
const Recovery = createContext<{
  account?: Account;
  remember: (account?: Account) => void;
} | null>(null);

// Only keep the identifier for a round trip to password recovery. Never put it
// in the URL, browser storage, or a different application's sign-in form.
export function RecoveryDraft({ children }: { children: ReactNode }) {
  const [account, remember] = useState<Account>();
  const path = usePathname();
  useEffect(() => {
    if (path !== "/forgot-password") remember(undefined);
  }, [path]);
  return <Recovery.Provider value={{ account, remember }}>{children}</Recovery.Provider>;
}

export function useRecoveryDraft(flow?: string) {
  const value = useContext(Recovery);
  return {
    identifier: value?.account?.flow === flow ? value?.account?.identifier : undefined,
    remember: (identifier: string) => value?.remember({ flow, identifier }),
  };
}
