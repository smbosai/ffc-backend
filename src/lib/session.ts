import { createHash } from "node:crypto";
import { timingSafeEqual } from "node:crypto";
import { getAuth } from "./auth";
import { store } from "./store";
import { backendProblem, devNoAuth, devStubAllowed, realAuthConfigured, usingDatabase } from "./mode";

export type Role = "admin" | "agent";
export interface Actor { kind: "staff"; id: string; role: Role } // practice users are a different type, see ./practice

export const PRACTICE_TOKEN_PREFIX = "prc_";

// Dev-only stub (sample data only). Never active in production: fails closed there.
export const DEV_TOKEN = "dev-token"; // acts as admin
export const DEV_AGENT_TOKEN = "dev-agent-token"; // acts as agent (to exercise role checks)

const same = (a: string, b: string) => {
  const x = Buffer.from(a), y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
};

/** FFC staff roles only. Anything else (a future outside account, a typo, nothing) gets NO access to staff routes. */
export const staffRole = (r: unknown): Role | null => (r === "admin" || r === "agent" ? r : null);

// Why a request was refused although it carried a valid token (read by unauthorized()).
const blocked = new WeakMap<Request, "password_change_required" | "two_factor_required">();

/** A valid sign-in that still has setting up to do: unauthorized(req) will say which. */
export const refuseUntilSetUp = (req: Request, why: "password_change_required" | "two_factor_required") => { blocked.set(req, why); };

/** What an account still has to do before it may use the app, or null. All staff see lead PII, so all need two steps. */
export function staffSetupNeeded(u: { mustChangePassword?: boolean; twoFactorEnabled?: boolean | null }) {
  if (u.mustChangePassword) return "password_change_required" as const;
  return u.twoFactorEnabled ? null : ("two_factor_required" as const);
}

/** FFC staff only (practice sessions never pass). Accepts `Authorization: Bearer <token>` (same for browser and native shell). */
export async function requireStaff(req: Request, opts: { allowSetup?: boolean } = {}): Promise<Actor | null> {
  const practiceSession = new RegExp(`^bearer\\s+${PRACTICE_TOKEN_PREFIX}`, "i").test(req.headers.get("authorization") ?? "");
  if (practiceSession) return null; // an outside firm's session is never staff, not even with login off
  if (devNoAuth()) { // local development on sample data only, see ./mode
    await store.record({ leadId: null, actor: "dev-no-auth", action: "auth.dev_bypass", detail: { method: req.method, path: new URL(req.url).pathname } });
    return { kind: "staff", id: "dev-no-auth", role: "admin" };
  }
  const header = req.headers.get("authorization") ?? "";
  if (!header.toLowerCase().startsWith("bearer ")) return null;
  const token = header.slice(7).trim();
  if (!token) return null;
  if (usingDatabase()) {
    // Database connected: real auth only, no fallback. Fails closed if the secret is missing.
    if (!realAuthConfigured()) return null;
    try {
      const s = await getAuth().api.getSession({ headers: req.headers });
      const u = s?.user as { id: string; role?: string; active?: boolean; mustChangePassword?: boolean; twoFactorEnabled?: boolean } | undefined;
      const role = staffRole(u?.role);
      // Setup not finished (one-time password, or no two-step sign-in yet): nothing works except /me,
      // change-password, sign-out and the sign-in endpoints themselves.
      const setup = u && role && u.active !== false && !opts.allowSetup ? staffSetupNeeded(u) : null;
      if (setup) { blocked.set(req, setup); return null; }
      return u && role && u.active !== false ? { kind: "staff", id: u.id, role } : null;
    } catch {
      return null;
    }
  }
  if (devStubAllowed() && same(token, DEV_TOKEN)) return { kind: "staff", id: "dev", role: "admin" };
  if (devStubAllowed() && same(token, DEV_AGENT_TOKEN)) return { kind: "staff", id: "dev-agent", role: "agent" };
  return null;
}

/** Website/call intake: shared secret header, not a user login. Fails closed if unset. */
export function isIntake(req: Request): boolean {
  const secret = process.env.FFC_LEADS_INTAKE_SECRET;
  const got = req.headers.get("x-ffc-intake-secret") ?? "";
  return Boolean(secret) && same(got, secret as string);
}

/** The go-live smoke test. Off unless FFC_SMOKE_TOKEN is set and long enough to be a real secret. */
export function isSmoke(value: unknown): boolean {
  const token = process.env.FFC_SMOKE_TOKEN ?? "";
  return token.length >= 32 && typeof value === "string" && same(value, token);
}

export const json = (body: unknown, status = 200) =>
  Response.json(body, { status, headers: { "cache-control": "no-store" } });
export const unauthorized = (req?: Request) =>
  req && blocked.has(req) ? json({ ok: false, error: blocked.get(req) }, 403) : json({ ok: false, error: "unauthorized" }, 401);
export const forbidden = () => json({ ok: false, error: "forbidden" }, 403);

/** 503 if the backend is misconfigured (fail closed). Call first in every /api/v1 handler. */
export const unavailable = () => {
  const p = backendProblem();
  return p ? json({ ok: false, error: "service_unavailable" }, 503) : null;
};

/** Best-effort client address and agent for the consent record (Vercel sets x-forwarded-for). */
/** Idempotency-Key header (website retries): 8-100 chars of [A-Za-z0-9-], else ignored. */
export const idempotencyKey = (req: Request): string | undefined => {
  const k = req.headers.get("idempotency-key") ?? "";
  return /^[A-Za-z0-9-]{8,100}$/.test(k) ? k : undefined;
};

export const clientMeta = (req: Request, trustForwarded = false) => {
  const h = req.headers;
  // Intake is server-to-server: the website forwards the claimant's address and agent in
  // x-ffc-client-ip / x-ffc-client-ua. Trusted ONLY after the intake secret has been verified.
  const ip = trustForwarded && h.get("x-ffc-client-ip") ? h.get("x-ffc-client-ip") : (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "");
  const ua = trustForwarded && h.get("x-ffc-client-ua") ? h.get("x-ffc-client-ua") : (h.get("user-agent") ?? "");
  return { ip: (ip ?? "").trim().slice(0, 64), userAgent: (ua ?? "").slice(0, 300) };
};

const digest = (v: string) => createHash("sha256").update(v).digest();
/** Authorization: Bearer CRON_SECRET. Fails closed when the secret is not set. */
export function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}
