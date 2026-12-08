"use client";
import { useEffect, useState } from "react";
import { hydrateToken } from "@/lib/token-store";

/** Loads the stored token (Keychain/Keystore in the native shell, localStorage in a browser) before any screen reads it. */
export default function TokenBoot({ children }: { children: React.ReactNode }) {
  const [ready, setReady] = useState(false);
  useEffect(() => { void hydrateToken().finally(() => setReady(true)); }, []);
  return ready ? <>{children}</> : null;
}
