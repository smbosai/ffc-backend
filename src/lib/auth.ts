import { betterAuth } from "better-auth";
import { bearer } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { db } from "@/db";
import * as schema from "@/db/schema";

// Better Auth: users live in our Postgres; the bearer plugin lets the browser and the
// Capacitor shell use the same token (Authorization: Bearer). Public sign-up is disabled:
// staff accounts are created by an admin script. Lazy so builds/dev work without a DB URL.
let _auth: ReturnType<typeof makeAuth> | null = null;
/** `allowSignUp` is only for the admin script (scripts/create-staff.ts); the app never sets it. */
export function makeAuth(opts: { allowSignUp?: boolean } = {}) {
  const secret = process.env.FFC_LEADS_AUTH_SECRET;
  if (!secret) throw new Error("FFC_LEADS_AUTH_SECRET is not set");
  return betterAuth({
    database: drizzleAdapter(db(), { provider: "pg", schema }),
    secret,
    // Explicit origin settings: FFC_LEADS_BASE_URL (this app's public URL) and, comma-separated,
    // FFC_LEADS_TRUSTED_ORIGINS (e.g. the Capacitor shell origins). Never derive trust from the request.
    baseURL: process.env.FFC_LEADS_BASE_URL || undefined,
    trustedOrigins: (process.env.FFC_LEADS_TRUSTED_ORIGINS ?? "").split(",").map((o) => o.trim()).filter(Boolean),
    // App role. input:false = a client can never set it, not even at sign-up; only our scripts/admin routes write it.
    user: { additionalFields: { role: { type: "string", required: false, defaultValue: "agent", input: false } } },
    emailAndPassword: { enabled: true, disableSignUp: !opts.allowSignUp, minPasswordLength: 12 },
    // PII app: 1-day sessions (default is 7), re-extended at most hourly.
    session: { expiresIn: 60 * 60 * 24, updateAge: 60 * 60 },
    // Memory storage is per-instance on serverless; store counters in Postgres so brute force is limited globally.
    rateLimit: { enabled: true, storage: "database", window: 60, max: 30, customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    plugins: [bearer()],
  });
}
export const getAuth = () => (_auth ??= makeAuth());
