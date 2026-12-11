import { ipKey } from "./consent-proof";
import { createHash } from "node:crypto";
import { store } from "./store";
import { clientMeta } from "./session";

export const SIGNIN_LIMIT = 10;
export const SIGNIN_WINDOW_SEC = 900;

/**
 * Per-email sign-in limit (10 attempts / 15 min), keyed by a hash so the table holds no email addresses.
 * Complements Better Auth's per-IP limit (5/min, database storage): together they stop one guesser rotating IPs
 * and one IP rotating emails. Tradeoff: someone can lock one email out for 15 minutes by spamming it.
 * Returns a 429 Response when over the limit, else null.
 */
export async function signInGuard(req: Request): Promise<Response | null> {
  if (!new URL(req.url).pathname.endsWith("/sign-in/email")) return null;
  let email = "";
  try { email = String(((await req.clone().json()) as { email?: unknown }).email ?? "").trim().toLowerCase(); } catch { /* not JSON: Better Auth rejects it */ }
  const key = email ? createHash("sha256").update(email).digest("hex").slice(0, 32) : ipKey(clientMeta(req).ip);
  if (await store.allow(`signin:${key}`, SIGNIN_LIMIT, SIGNIN_WINDOW_SEC)) return null;
  return Response.json({ ok: false, error: "rate_limited" }, { status: 429, headers: { "retry-after": String(SIGNIN_WINDOW_SEC), "cache-control": "no-store" } });
}
