// One place that decides which backend is live. Security rule: the dev token and the dev login
// stub exist ONLY while the in-memory (fake data) store is active. If a database is configured,
// real auth is the only way in, whatever NODE_ENV says.
export const databaseUrl = () => process.env.FFC_LEADS_DATABASE_URL || "";
export const usingDatabase = () => Boolean(databaseUrl());
export const devStubAllowed = () => !usingDatabase() && process.env.NODE_ENV !== "production";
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
