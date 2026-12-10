"use client";
// Where the bearer token lives.
//  - Native shell (Capacitor iOS/Android): Keychain / Android Keystore via capacitor-secure-storage-plugin. NEVER localStorage.
//  - Normal browser: localStorage (unchanged behaviour; the web fallback).
// getToken() stays synchronous for the whole app: it reads a memory copy that `hydrateToken()` fills once at startup
// (see TokenBoot). Writes update memory immediately and persist in the background.
import { Capacitor } from "@capacitor/core";

const KEY = "ffc-token";
let memory: string | null = null;
let hydrated: Promise<void> | null = null;

export const isNative = () => typeof window !== "undefined" && Capacitor.isNativePlatform();

async function secure() {
  return (await import("capacitor-secure-storage-plugin")).SecureStoragePlugin;
}

export function hydrateToken(): Promise<void> {
  if (typeof window === "undefined") return Promise.resolve();
  hydrated ??= (async () => {
    if (!isNative()) { memory = localStorage.getItem(KEY); return; }
    localStorage.removeItem(KEY); // never leave a token in web storage inside the shell
    try { memory = (await (await secure()).get({ key: KEY })).value; } catch { memory = null; } // plugin throws when the key is absent
  })();
  return hydrated;
}

// Dev "login off" mode: the root layout puts a marker on <body>; screens then treat the visitor as signed in.
// The marker only affects the UI. The server decides on every request.
export const getToken = () => memory ?? (typeof document !== "undefined" && document.body?.dataset.devNoAuth ? "dev-no-auth" : null);

export function setToken(t: string) {
  memory = t;
  if (!isNative()) { localStorage.setItem(KEY, t); return; }
  void secure().then((s) => s.set({ key: KEY, value: t })).catch(() => { /* token stays in memory for this session; next launch asks to sign in */ });
}

export function clearToken() {
  memory = null;
  if (!isNative()) { localStorage.removeItem(KEY); return; }
  void secure().then((s) => s.remove({ key: KEY })).catch(() => {});
}
