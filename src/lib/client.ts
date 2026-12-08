"use client";
// Thin API client. Same calls a native app makes. The token is kept in localStorage for
// now (TODO: secure storage before the store build); in the Capacitor shell move it to secure storage (Keychain/Keystore).
const KEY = "ffc-token";
export const getToken = () => (typeof window === "undefined" ? null : localStorage.getItem(KEY));
export const setToken = (t: string) => localStorage.setItem(KEY, t);
export const clearToken = () => localStorage.removeItem(KEY);

export async function api<T>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${getToken() ?? ""}`, ...init.headers },
  });
  return { status: res.status, data: (await res.json().catch(() => ({}))) as T };
}
