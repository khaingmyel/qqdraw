import type { Metadata } from "next";
import { Geist_Mono, Inter } from "next/font/google";
import "@excalidraw/excalidraw/index.css";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/theme-provider";

const inter = Inter({
  variable: "--font-inter",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: "qqdraw — a shared mood board",
  description:
    "A multiplayer mood board for collecting references, screenshots and scribbles together, in realtime.",
};

/**
 * Applied before the first paint so a dark-mode reload never flashes paper.
 * Mirrors `ThemeProvider`'s storage key and attribute.
 */
const THEME_BOOT_SCRIPT = `(function(){try{var s=localStorage.getItem("qqdraw-theme");var m=s==="light"||s==="dark"?s:(window.matchMedia("(prefers-color-scheme: dark)").matches?"dark":"light");document.documentElement.dataset.theme=m;}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html
      lang="en"
      className={`${inter.variable} ${geistMono.variable} h-full antialiased`}
      suppressHydrationWarning
    >
      <body className="flex min-h-full flex-col">
        <script dangerouslySetInnerHTML={{ __html: THEME_BOOT_SCRIPT }} />
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}
