"use client";

import { type ComponentProps, createContext, type ReactNode, useContext } from "react";

// A private console can use a different host. Personal routes always belong
// to the issuer, never to the restricted console or the embedding site.
const Origin = createContext("");

export function AccountLinks({ origin, children }: { origin: string; children: ReactNode }) {
  return <Origin.Provider value={origin}>{children}</Origin.Provider>;
}

export function AccountLink({
  href,
  ...props
}: ComponentProps<"a"> & { href: `/account/${string}` }) {
  const origin = useContext(Origin);
  return <a {...props} href={origin + href} />;
}
