import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { authBaseUrl } from "./mode";
import * as schema from "@/db/schema";

// Better Auth: users live in our Postgres; the bearer plugin lets the browser and the
// Capacitor shell use the same token (Authorization: Bearer). Public sign-up is disabled:
// staff accounts are created by an admin script. Lazy so builds/dev work without a DB URL.
let _auth: ReturnType<typeof makeAuth> | null = null;
/** `allowSignUp` is only for server-side staff creation (scripts and the admin API), never for the public auth route. */
export function makeAuth(opts: { allowSignUp?: boolean } = {}) {
  const secret = process.env.FFC_LEADS_AUTH_SECRET;
  if (!secret) throw new Error("FFC_LEADS_AUTH_SECRET is not set");
  return betterAuth({
    database: drizzleAdapter(db(), { provider: "pg", schema }),
    secret,
    // Explicit origin settings (see DEPLOY.md): the app's public URL from FFC_LEADS_AUTH_URL / BETTER_AUTH_URL, plus
    // comma-separated FFC_LEADS_TRUSTED_ORIGINS (e.g. the Capacitor shell origins). Trust is never derived from the request.
    baseURL: authBaseUrl() || undefined,
    trustedOrigins: [
      ...(process.env.FFC_LEADS_TRUSTED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
      // Dev only: the tailnet/LAN hosts listed in FFC_DEV_ORIGINS, on the dev port.
      ...(process.env.NODE_ENV === "production" ? [] : (process.env.FFC_DEV_ORIGINS ?? "").split(",").map((h) => h.trim()).filter(Boolean).map((h) => `http://${h}:3220`)),
    ],
    // App role. input:false = a client can never set it, not even at sign-up; only our scripts/admin routes write it.
    user: { additionalFields: {
      role: { type: "string", required: false, defaultValue: "none", input: false },
      firmId: { type: "string", required: false, input: false },
      firmRole: { type: "string", required: false, input: false },
      active: { type: "boolean", required: false, defaultValue: true, input: false },
      mustChangePassword: { type: "boolean", required: false, defaultValue: false, input: false },
    } },
    // Deactivated staff cannot start a new session (existing sessions are deleted when they are deactivated).
    databaseHooks: { session: { create: { before: async (session) => {
      const [u] = await db().select({ active: schema.user.active }).from(schema.user).where(eq(schema.user.id, String(session.userId)));
      return u?.active === false ? false : undefined;
    } } } },
    emailAndPassword: { enabled: true, disableSignUp: !opts.allowSignUp, autoSignIn: false, minPasswordLength: 12 },
    // PII app: 1-day sessions (default is 7), re-extended at most hourly.
    session: { expiresIn: 60 * 60 * 24, updateAge: 60 * 60 },
    // Memory storage is per-instance on serverless; store counters in Postgres so brute force is limited globally.
    rateLimit: { enabled: true, storage: "database", window: 60, max: 30, customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    // Password changes go through /api/v1/me/password (audited, clears the forced-change flag), not the raw route.
    disabledPaths: ["/change-password"],
    plugins: [bearer()],
  });
}
export const getAuth = () => (_auth ??= makeAuth());
