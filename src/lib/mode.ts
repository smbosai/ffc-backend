// One place that decides which backend is live. Security rule: the dev token and the dev login
// stub exist ONLY while the in-memory (fake data) store is active. If a database is configured,
// real auth is the only way in, whatever NODE_ENV says.
export const databaseUrl = () => process.env.FFC_LEADS_DATABASE_URL || "";
export const usingDatabase = () => Boolean(databaseUrl());
export const devStubAllowed = () => !usingDatabase() && process.env.NODE_ENV !== "production" && !process.env.VERCEL;
/** True only when the app is really running on sample data: the sign-in page shows its developer note on this and nothing else. */
export const sampleModeActive = () => devStubAllowed() && !backendProblem();
/**
 * DEV ONLY "login off" (FFC_DEV_NO_AUTH=1): every visitor is an admin. Takes effect only on a development server
 * (NODE_ENV exactly "development", not Vercel) running on the in-memory fake data. Never with a database.
 * This is the only place that reads the variable.
 */
let warnedNoAuth = false;
export function devNoAuth(): boolean {
  if (process.env.FFC_DEV_NO_AUTH !== "1") return false;
  const on = process.env.NODE_ENV === "development" && !process.env.VERCEL && !usingDatabase();
  if (!on && !warnedNoAuth) { warnedNoAuth = true; console.error("!!! FFC_DEV_NO_AUTH IGNORED: it needs a local development server on sample data (no database). Login stays ON."); }
  return on;
}
/** Called from next.config.ts, so `next build` and server start refuse to run with the flag in production or on Vercel. */
export function assertNoAuthFlagSafe(): void {
  if (process.env.FFC_DEV_NO_AUTH && (process.env.NODE_ENV === "production" || process.env.VERCEL))
    throw new Error("FFC_DEV_NO_AUTH is set in production or on Vercel. Remove it: it turns the login off.");
}
/**
 * Called from next.config.ts: a real deploy (Vercel production, or production with a database) refuses to build or
 * start without the consent-record key. A local or CI build with neither still works.
 */
export function assertHashSaltSet(): void {
  if (process.env.NODE_ENV === "production" && (process.env.VERCEL_ENV === "production" || usingDatabase()) && !process.env.FFC_IP_HASH_SALT)
    throw new Error("FFC_IP_HASH_SALT is not set. Set it once (never rotate it) before deploying.");
}
export const realAuthConfigured = () => usingDatabase() && Boolean(process.env.FFC_LEADS_AUTH_SECRET);

/** Why the backend must refuse to serve, or null. Production never falls back to fake in-memory data. */
export function backendProblem(): string | null {
  if (usingDatabase()) {
    if (!process.env.FFC_LEADS_AUTH_SECRET) return "auth_secret_missing";
    return authBaseUrl() ? null : "auth_url_missing";
  }
  return process.env.NODE_ENV === "production" ? "database_not_configured" : null;
}

/**
 * Public URL of this app, used by Better Auth (cookies, redirects, origin checks).
 * FFC_LEADS_AUTH_URL, else BETTER_AUTH_URL. Dev default is localhost; production has no default (see backendProblem).
 */
export const authBaseUrl = () =>
  process.env.FFC_LEADS_AUTH_URL || process.env.BETTER_AUTH_URL || (process.env.NODE_ENV === "production" ? "" : "http://localhost:3220");
