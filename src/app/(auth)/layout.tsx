"use client";
import { ShieldCheck } from "lucide-react";
import { usePathname } from "next/navigation";
import type { ReactNode } from "react";
import { AccountInfo } from "@/components/auth-info";
import { Brand, ThemeToggle } from "@/components/brand";
import { Separator } from "@/components/ui/separator";

export default function AuthLayout({ children }: { children: ReactNode }) {
  const path = usePathname();
  const request = path === "/consent" || path === "/challenge";
  return (
    <main className={request ? "request-shell" : "auth-shell"}>
      <div className="auth-landscape" aria-hidden="true" />
      <section className="auth-area" aria-label="SEER Authority">
        <div className="auth-toolbar">
          <Brand size="compact" />
          <ThemeToggle />
        </div>
        <div className="auth-middle">
          <div className="auth-content">
            <div className="auth-brand">
              <Brand size={request ? "header" : "full"} />
            </div>
            {children}
          </div>
        </div>
        {request ? (
          <footer className="request-footer">
            <ShieldCheck aria-hidden="true" size={15} /> 由 SEER Authority 确认你的身份
          </footer>
        ) : (
          <footer className="auth-footer">
            <AccountInfo topic="terms" />
            <Separator orientation="vertical" />
            <AccountInfo topic="privacy" />
          </footer>
        )}
      </section>
    </main>
  );
}
