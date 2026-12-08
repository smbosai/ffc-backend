import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import "./globals.css";
import TokenBoot from "@/components/TokenBoot";

export const metadata: Metadata = {
  title: "FFC Leads",
  description: "FaultFreeClaims lead inbox (staff only)",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "FFC Leads", statusBarStyle: "default" },
};

// viewport-fit=cover lets us use safe-area insets inside the native shell.
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0f3d5e" };

// Dynamic rendering so the proxy's per-request CSP nonce reaches Next's inline scripts.
export default async function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  await connection();
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900"><TokenBoot>{children}</TokenBoot></body>
    </html>
  );
}
