import type { Metadata, Viewport } from "next";
import { connection } from "next/server";
import { headers } from "next/headers";
import StyleNonce from "@/components/StyleNonce";
import "./globals.css";
import TokenBoot from "@/components/TokenBoot";
import AppShell from "@/components/AppShell";
import { devNoAuth } from "@/lib/mode";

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
  const noAuth = devNoAuth();
  const nonce = (await headers()).get("x-nonce") ?? "";
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-background text-foreground" data-dev-no-auth={noAuth ? "1" : undefined}>
        <StyleNonce nonce={nonce} />
        <TokenBoot><AppShell>{children}</AppShell></TokenBoot>
        {noAuth && <div role="status" className="pointer-events-none fixed bottom-2 left-1/2 z-50 -translate-x-1/2 rounded-full bg-red-700 px-3 py-1 text-xs font-bold whitespace-nowrap text-white">DEV MODE: login off</div>}
      </body>
    </html>
  );
}
