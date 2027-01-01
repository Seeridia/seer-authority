import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  title: { default: "SEER Authority", template: "%s · SEER Authority" },
  robots: { index: false, follow: false },
  referrer: "no-referrer",
};

// Resolve both before the first paint. A tab keeps its artwork across full-page
// navigations (including the trip to GitHub). No identity data goes into storage.
const appearance = `(() => {
  const root = document.documentElement;
  const choices = 'abcdefgh';
  let visual = choices[Math.floor(Math.random() * choices.length)];
  let dark = matchMedia('(prefers-color-scheme: dark)').matches;
  try {
    const stored = localStorage.getItem('seer.theme') || sessionStorage.getItem('seer.visual');
    if (stored && /^[a-h]$/.test(stored)) visual = stored;
    sessionStorage.setItem('seer.visual', visual);
    const mode = localStorage.getItem('seer.mode');
    if (mode === 'light' || mode === 'dark') dark = mode === 'dark';
  } catch {}
  root.dataset.visual = visual;
  root.classList.toggle('dark', dark);
})();`;

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="zh-CN" suppressHydrationWarning>
      <head>
        <script>{appearance}</script>
      </head>
      <body>{children}</body>
    </html>
  );
}
