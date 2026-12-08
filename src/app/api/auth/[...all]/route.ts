import { toNextJsHandler } from "better-auth/next-js";
import { getAuth } from "@/lib/auth";
import { hasDatabase } from "@/db";

// Better Auth endpoints (sign-in/email returns a bearer token in the `set-auth-token` header).
const off = () => Response.json({ ok: false, error: "auth_not_configured" }, { status: 503 });
const ready = () => hasDatabase() && Boolean(process.env.FFC_LEADS_AUTH_SECRET);

export const GET = (req: Request) => (ready() ? toNextJsHandler(getAuth()).GET(req) : off());
export const POST = (req: Request) => (ready() ? toNextJsHandler(getAuth()).POST(req) : off());
