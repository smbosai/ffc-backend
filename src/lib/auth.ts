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
    emailAndPassword: { enabled: true, disableSignUp: !opts.allowSignUp, minPasswordLength: 12 },
    plugins: [bearer()],
  });
}
export const getAuth = () => (_auth ??= makeAuth());
