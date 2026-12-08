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
  const data = (await res.json().catch(() => ({}))) as T;
  // A one-time password must be replaced before anything else works.
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- plain module (no router); a full navigation is what we want here
  if (res.status === 403 && (data as { error?: string }).error === "password_change_required" && typeof window !== "undefined" && location.pathname !== "/account/password") window.location.href = "/account/password";
  return { status: res.status, data };
}
