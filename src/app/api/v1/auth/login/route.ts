import { DEV_TOKEN, json } from "@/lib/session";
import { devStubAllowed } from "@/lib/mode";

// DEV-ONLY login stub so the UI works on sample data before Neon/Better Auth are wired.
// Only while the in-memory store is active; never with a database or in production (use /api/auth/sign-in/email then).
export async function POST(req: Request) {
  if (!devStubAllowed()) return json({ ok: false, error: "not_available" }, 404);
  let b: { password?: unknown } = {};
  try { b = await req.json(); } catch {}
  if (b.password !== "dev-password") return json({ ok: false, error: "invalid_credentials" }, 401);
  return json({ ok: true, token: DEV_TOKEN });
}
