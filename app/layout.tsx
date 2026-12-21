import { Plus_Jakarta_Sans } from "next/font/google";
import Theme from "./theme";
import "./globals.css";

const font = Plus_Jakarta_Sans({ subsets: ["latin"], display: "swap" });
export const metadata = { title: "NYC SideQuest | Prompt Chain Tool" };

export default function Layout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en" className={font.className} suppressHydrationWarning>
      <body>
        <script dangerouslySetInnerHTML={{ __html: `
          try { document.documentElement.dataset.theme = localStorage.getItem("theme") || "system" } catch {}
        ` }} />
        <Theme />
        {children}
      </body>
    </html>
  );
}
