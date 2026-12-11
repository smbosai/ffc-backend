"use client";
// Thin API client. Same calls a native app makes. The bearer token lives in ./token-store (Keychain/Keystore in the
// Capacitor shell, localStorage in a normal browser).
import { clearToken, getToken, setToken } from "./token-store";
export { clearToken, getToken, setToken };

export async function api<T>(path: string, init: RequestInit = {}): Promise<{ status: number; data: T }> {
  const res = await fetch(path, {
    ...init,
    headers: { "content-type": "application/json", authorization: `Bearer ${getToken() ?? ""}`, ...init.headers },
  });
  const data = (await res.json().catch(() => ({}))) as T;
  // A one-time password must be replaced before anything else works.
  if (res.status === 403 && (data as { error?: string }).error === "two_factor_required" && typeof window !== "undefined" && location.pathname !== "/account/two-factor")
    window.location.href = "/account/two-factor"; // eslint-disable-line @next/next/no-location-assign-relative-destination -- plain module (no router); a full navigation is what we want here
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- as above
  if (res.status === 403 && (data as { error?: string }).error === "password_change_required" && typeof window !== "undefined" && location.pathname !== "/account/password") window.location.href = "/account/password";
  return { status: res.status, data };
}
