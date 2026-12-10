import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { realAuthConfigured } from "@/lib/mode";
import { signInGuard } from "@/lib/signin-guard";

// Better Auth endpoints (sign-in/email returns a bearer token in the `set-auth-token` header).
// Sign-in is limited two ways: per IP + path by Better Auth (database storage, 5/min, see src/lib/auth.ts),
// and per email in src/lib/signin-guard.ts (10 attempts / 15 min).
const off = () => Response.json({ ok: false, error: "auth_not_configured" }, { status: 503 });
export const GET = (req: Request) => (realAuthConfigured() ? toNextJsHandler(getAuth()).GET(req) : off());
export async function POST(req: Request) {
  if (!realAuthConfigured()) return off();
  return (await signInGuard(req)) ?? toNextJsHandler(getAuth()).POST(req);
}
