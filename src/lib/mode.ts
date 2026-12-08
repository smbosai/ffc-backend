// One place that decides which backend is live. Security rule: the dev token and the dev login
// stub exist ONLY while the in-memory (fake data) store is active. If a database is configured,
// real auth is the only way in, whatever NODE_ENV says.
export const databaseUrl = () => process.env.FFC_LEADS_DATABASE_URL || "";
export const usingDatabase = () => Boolean(databaseUrl());
export const devStubAllowed = () => !usingDatabase() && process.env.NODE_ENV !== "production";
export const realAuthConfigured = () => usingDatabase() && Boolean(process.env.FFC_LEADS_AUTH_SECRET);

/** Why the backend must refuse to serve, or null. Production never falls back to fake in-memory data. */
export function backendProblem(): string | null {
  if (usingDatabase()) return process.env.FFC_LEADS_AUTH_SECRET ? null : "auth_secret_missing";
  return process.env.NODE_ENV === "production" ? "database_not_configured" : null;
}
