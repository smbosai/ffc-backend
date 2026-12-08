import type { Metadata, Viewport } from "next";
import "./globals.css";

export const metadata: Metadata = {
  title: "FFC Leads",
  description: "FaultFreeClaims lead inbox (staff only)",
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: "FFC Leads", statusBarStyle: "default" },
};

// viewport-fit=cover lets us use safe-area insets inside the native shell.
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#0f3d5e" };

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en" className="h-full antialiased">
      <body className="min-h-full flex flex-col bg-slate-50 text-slate-900">{children}</body>
    </html>
  );
}
