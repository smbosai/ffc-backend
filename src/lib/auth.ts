import { betterAuth } from "better-auth";
import { bearer, twoFactor } from "better-auth/plugins";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import { and, eq, like } from "drizzle-orm";
import { db } from "@/db";
import { authBaseUrl } from "./mode";
import { noteSignIn } from "./new-device";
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
export const STAFF_TRUST_DAYS = 7;
export const FIRM_TRUST_DAYS = 30;
type TrustCarry = { trustUntil?: Date };
/** The plugin keeps one row per trusted device: identifier "trust-device-…", value = the user id. */
export const revokeTrustedDevices = (userId: string) =>
  db().delete(schema.verification).where(and(eq(schema.verification.value, userId), like(schema.verification.identifier, "trust-device-%")));
export const revokeResetLinks = (userId: string) =>
  db().delete(schema.verification).where(and(eq(schema.verification.value, userId), like(schema.verification.identifier, "reset-password:%")));
// First code accepted: record it, and end every session opened with the password alone (a new one follows).
async function enrolled(userId: string) {
  await revokeTrustedDevices(userId);
  await db().delete(schema.session).where(eq(schema.session.userId, userId));
  const [u] = await db().select({ role: schema.user.role, firmId: schema.user.firmId }).from(schema.user).where(eq(schema.user.id, userId));
  await db().insert(schema.auditEvents).values(u?.role === "firm"
    ? { leadId: null, actor: `practice:${userId}`, action: "practice.two_factor_enrolled", detail: { attorneyId: u.firmId ?? "", memberId: userId } }
    : { leadId: null, actor: userId, action: "staff.two_factor_enrolled", detail: { userId } });
}
export function makeAuth(opts: AuthOptions = {}) {
  const secret = process.env.FFC_LEADS_AUTH_SECRET;
  if (!secret) throw new Error("FFC_LEADS_AUTH_SECRET is not set");
  return betterAuth({
    database: opts.test?.database ?? drizzleAdapter(db(), { provider: "pg", schema }),
    secret,
    // Set, not left to the default: its info lines name the email address involved (e.g. "Sign-up attempt for existing email"). Warnings and errors only.
    logger: { level: "warn" },
    // Explicit origin settings (see docs/DEPLOY.md): the app's public URL from FFC_LEADS_AUTH_URL / BETTER_AUTH_URL, plus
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
    databaseHooks: {
      session: { create: { after: async (session, ctx) => {
        if (!opts.test) await noteSignIn(String(session.userId), String(session.userAgent ?? ""), ctx?.path ?? "");
      }, before: async (session) => {
        if (opts.test) return undefined;
        const [u] = await db().select({ active: schema.user.active }).from(schema.user).where(eq(schema.user.id, String(session.userId)));
        return u?.active === false ? false : undefined;
      } } },
      // Only the change from off to on (the first accepted code), never a later update of an enrolled user.
      user: { update: { after: async (u, ctx) => {
        const was = (ctx?.context.session?.user as { twoFactorEnabled?: boolean } | undefined);
        if (ctx?.path === "/two-factor/verify-totp" && was && !was.twoFactorEnabled && (u as { twoFactorEnabled?: boolean }).twoFactorEnabled)
          await (opts.test ? opts.test.onEnrolled?.(u.id) : enrolled(u.id));
      } } },
      // A trusted device lasts a FIXED time from when the code was entered: 30 days for a firm's person, 7 for anyone
      // else (an unknown role gets the short one). The plugin is set to the longer time and replaces the record at each
      // trusted sign-in, so cap a new one by role and carry the old end date over to its replacement.
      verification: {
        delete: { before: async (v, ctx) => {
          if (ctx?.path === "/sign-in/email" && String(v.identifier).startsWith("trust-device-")) (ctx.context as TrustCarry).trustUntil = v.expiresAt;
        } },
        create: { before: async (v, ctx) => {
          if (!String(v.identifier).startsWith("trust-device-")) return undefined;
          const until = (ctx?.context as TrustCarry | undefined)?.trustUntil;
          if (until) return { data: { ...v, expiresAt: until } };
          const who = (await ctx?.context.internalAdapter.findUserById(String(v.value))) as { role?: string } | null | undefined;
          if (who?.role === "firm") return undefined;
          return { data: { ...v, expiresAt: new Date(Math.min(new Date(v.expiresAt).getTime(), Date.now() + STAFF_TRUST_DAYS * 86_400_000)) } };
        } },
      },
    },
    // A reset link is made only by an admin action (src/lib/staff.ts): one use, 1 hour. Using it ends every session.
    emailAndPassword: { enabled: true, disableSignUp: !opts.allowSignUp, autoSignIn: false, minPasswordLength: 12, revokeSessionsOnPasswordReset: true,
      onPasswordReset: async ({ user: u }) => {
        if (opts.test) return;
        await db().update(schema.user).set({ mustChangePassword: false, updatedAt: new Date() }).where(eq(schema.user.id, u.id));
        await revokeTrustedDevices(u.id);
        await revokeResetLinks(u.id);
        const [who] = await db().select({ role: schema.user.role, firmId: schema.user.firmId }).from(schema.user).where(eq(schema.user.id, u.id));
        await db().insert(schema.auditEvents).values(who?.role === "firm"
          ? { leadId: null, actor: `practice:${u.id}`, action: "practice.password_changed", detail: { attorneyId: who.firmId ?? "", memberId: u.id, with: "reset_link" } }
          : { leadId: null, actor: u.id, action: "staff.password_changed", detail: { userId: u.id, with: "reset_link" } });
      } },
    // PII app: 1-day sessions (default is 7), re-extended at most hourly.
    session: { expiresIn: 60 * 60 * 24, updateAge: 60 * 60 },
    // Memory storage is per-instance on serverless; store counters in Postgres so brute force is limited globally.
    // Code attempts: the twoFactor plugin adds 3 per 10 s per address on /two-factor/*, and locks an account for 15 min
    // after 10 wrong codes at sign-in.
    rateLimit: { enabled: !opts.test, storage: "database", window: 60, max: 30, customRules: { "/sign-in/email": { window: 60, max: 5 } } },
    // Password changes go through /api/v1/me/password (audited, clears the forced-change flag), not the raw route.
    // Nobody turns two-step sign-in off, reads the secret back or makes new backup codes: recovery is a backup code or
    // an admin reset (audited). The plugin itself refuses /two-factor/enable once an authenticator is verified.
    // /update-user: this app never lets a user edit their own record.
    disabledPaths: ["/change-password", "/request-password-reset", "/update-user", "/two-factor/generate-backup-codes", "/two-factor/disable", "/two-factor/get-totp-uri", "/two-factor/send-otp", "/two-factor/verify-otp"],
    // "Trust this device" skips the code (7 days staff, 30 firm, see the hook above) from when it was entered (signed httpOnly cookie). The password
    // is still asked. Ended by a password change or reset, a two-step reset or deactivation (revokeTrustedDevices).
    plugins: [bearer(), twoFactor({ issuer: "FFC Leads", trustDeviceMaxAge: FIRM_TRUST_DAYS * 86_400 })],
  });
}
export const getAuth = () => (_auth ??= makeAuth());
