import { betterAuth } from "better-auth";
import { bearer, twoFactor } from "better-auth/plugins";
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
export interface AuthOptions {
  allowSignUp?: boolean;
  /** Tests only: run the same configuration on Better Auth's in-memory adapter. */
  test?: { database: Parameters<typeof betterAuth>[0]["database"]; onEnrolled?: (userId: string) => void };
}
// First code accepted: record it, and end every session opened with the password alone (a new one follows).
async function enrolled(userId: string) {
  await db().delete(schema.session).where(eq(schema.session.userId, userId));
  await db().insert(schema.auditEvents).values({ leadId: null, actor: userId, action: "staff.two_factor_enrolled", detail: { userId } });
}
export function makeAuth(opts: AuthOptions = {}) {
  const secret = process.env.FFC_LEADS_AUTH_SECRET;
  if (!secret) throw new Error("FFC_LEADS_AUTH_SECRET is not set");
  return betterAuth({
    database: opts.test?.database ?? drizzleAdapter(db(), { provider: "pg", schema }),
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
      role: { type: "string", required: false, defaultValue: "agent", input: false },
      active: { type: "boolean", required: false, defaultValue: true, input: false },
      mustChangePassword: { type: "boolean", required: false, defaultValue: false, input: false },
    } },
    // Deactivated staff cannot start a new session (existing sessions are deleted when they are deactivated).
    databaseHooks: {
      session: { create: { before: async (session) => {
        if (opts.test) return undefined;
        const [u] = await db().select({ active: schema.user.active }).from(schema.user).where(eq(schema.user.id, String(session.userId)));
        return u?.active === false ? false : undefined;
      } } },
      user: { update: { after: async (u) => {
        if ((u as { twoFactorEnabled?: boolean }).twoFactorEnabled) await (opts.test ? opts.test.onEnrolled?.(u.id) : enrolled(u.id));
      } } },
    },
    emailAndPassword: { enabled: true, disableSignUp: !opts.allowSignUp, autoSignIn: false, minPasswordLength: 12 },
    // PII app: 1-day sessions (default is 7), re-extended at most hourly.
    session: { expiresIn: 60 * 60 * 24, updateAge: 60 * 60 },
    // Memory storage is per-instance on serverless; store counters in Postgres so brute force is limited globally.
    // Code attempts: the twoFactor plugin adds 3 per 10 s per address on /two-factor/*, and locks an account for 15 min
    // after 10 wrong codes at sign-in.
    rateLimit: { enabled: !opts.test, storage: "database", window: 60, max: 30, customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    // Password changes go through /api/v1/me/password (audited, clears the forced-change flag), not the raw route.
    // Nobody turns two-step sign-in off or reads the secret back: recovery is a backup code or an admin reset (audited).
    disabledPaths: ["/change-password", "/two-factor/disable", "/two-factor/get-totp-uri", "/two-factor/send-otp", "/two-factor/verify-otp"],
    // trustDeviceMaxAge 0: no "remember this device", a code is asked at every sign-in.
    plugins: [bearer(), twoFactor({ issuer: "FFC Leads", trustDeviceMaxAge: 0 })],
  });
}
export const getAuth = () => (_auth ??= makeAuth());
