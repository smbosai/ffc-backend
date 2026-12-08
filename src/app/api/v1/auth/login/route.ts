import { DEV_TOKEN, json } from "@/lib/session";
import { hasDatabase } from "@/db";

// DEV-ONLY login stub so the UI works on sample data before Neon/Better Auth are wired.
// Disabled in production and whenever a database is configured (use /api/auth/sign-in/email then).
export async function POST(req: Request) {
  if (process.env.NODE_ENV === "production" || hasDatabase()) return json({ ok: false, error: "not_available" }, 404);
  let b: { password?: unknown } = {};
  try { b = await req.json(); } catch {}
  if (b.password !== "dev-password") return json({ ok: false, error: "invalid_credentials" }, 401);
  return json({ ok: true, token: DEV_TOKEN });
}
