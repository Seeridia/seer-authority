import { ChevronDown, Globe } from "lucide-react";
import { headers } from "next/headers";
import type { ReactNode } from "react";
import { AccountInfo, LoginHelp } from "@/components/auth-info";
import { RecoveryDraft } from "@/components/auth-recovery";
import { Brand, ThemeToggle } from "@/components/brand";
import { connections } from "@/server/identity/providers";
import { getRuntime } from "@/server/runtime";

export default async function AuthLayout({ children }: { children: ReactNode }) {
  const h = await headers();
  let mail = false;
  let external = false;
  try {
    const { settings } = getRuntime();
    if (h.get("host") === new URL(settings.origin).host) {
      mail = !!settings.mailer;
      external = connections(settings).some((entry) => entry.status === "ready");
    }
  } catch {
    // Let the page show its unavailable state without advertising providers.
  }
  return (
    <main className="auth-shell">
      <div className="auth-landscape" aria-hidden="true" />
      <section className="auth-area" aria-label="SEER Authority">
        <div className="auth-toolbar">
          <Brand size="compact" />
          <LoginHelp mail={mail} external={external} />
        </div>
        <div className="auth-middle">
          <div className="auth-content">
            <RecoveryDraft>{children}</RecoveryDraft>
          </div>
        </div>
        <footer className="auth-footer">
          <AccountInfo topic="terms" />
          <AccountInfo topic="privacy" />
          <details className="auth-preferences">
            <summary>
              <Globe size={16} aria-hidden="true" />
              简体中文
              <ChevronDown size={14} aria-hidden="true" />
            </summary>
            <div>
              外观
              <ThemeToggle />
            </div>
          </details>
        </footer>
      </section>
    </main>
  );
}
