import { prefix, route } from "@/lib/navigation";
import type { ReactNode } from "react";
import "../styles.css";

export type Params = Promise<{ slug?: string[] }>;

const initTheme = `try{document.documentElement.dataset.theme=localStorage.getItem("seer-docs-theme")||(matchMedia("(prefers-color-scheme:dark)").matches?"dark":"light")}catch{}`;

export default async function Layout({ children, params }: { children: ReactNode; params: Params }) {
  const { lang } = route((await params).slug);
  return <html lang={lang === "zh" ? "zh-CN" : "en"} suppressHydrationWarning>
    <head>
      <link rel="icon" type="image/svg+xml" href={prefix + "/design/flower.svg"}/>
      <script dangerouslySetInnerHTML={{ __html: initTheme }}/>
    </head>
    <body>{children}</body>
  </html>;
}
