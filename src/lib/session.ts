import { timingSafeEqual } from "node:crypto";
import { getAuth } from "./auth";
import { backendProblem, devStubAllowed, realAuthConfigured, usingDatabase } from "./mode";

export interface Actor { id: string }

// Dev-only stub (sample data only). Never active in production: fails closed there.
export const DEV_TOKEN = "dev-token";

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** Staff auth. Accepts `Authorization: Bearer <token>` (same for browser and native shell). */
export async function getActor(req: Request): Promise<Actor | null> {
  const header = req.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  if (usingDatabase()) {
    // Database connected: real auth only, no fallback. Fails closed if the secret is missing.
    if (!realAuthConfigured()) return null;
    try {
      const s = await getAuth().api.getSession({ headers: req.headers });
      return s ? { id: s.user.id } : null;
    } catch {
      return null;
    }
  }
  if (devStubAllowed() && same(token, DEV_TOKEN)) return { id: "dev" };
  return null;
}

/** Website/call intake: shared secret header, not a user login. Fails closed if unset. */
export function isIntake(req: Request): boolean {
  const secret = process.env.FFC_LEADS_INTAKE_SECRET;
  const got = req.headers.get("x-ffc-intake-secret") ?? "";
  return Boolean(secret) && same(got, secret as string);
}

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const unauthorized = () => json({ ok: false, error: "unauthorized" }, 401);

/** 503 if the backend is misconfigured (fail closed). Call first in every /api/v1 handler. */
export const unavailable = () => {
  const p = backendProblem();
  return p ? json({ ok: false, error: "service_unavailable" }, 503) : null;
};

/** Best-effort client address and agent for the consent record (Vercel sets x-forwarded-for). */
export const clientMeta = (req: Request, trustForwarded = false) => {
  const h = req.headers;
  // Intake is server-to-server: the website forwards the claimant's address and agent in
  // x-ffc-client-ip / x-ffc-client-ua. Trusted ONLY after the intake secret has been verified.
  const ip = trustForwarded && h.get("x-ffc-client-ip") ? h.get("x-ffc-client-ip") : (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "");
  const ua = trustForwarded && h.get("x-ffc-client-ua") ? h.get("x-ffc-client-ua") : (h.get("user-agent") ?? "");
  return { ip: (ip ?? "").trim().slice(0, 64), userAgent: (ua ?? "").slice(0, 300) };
};
