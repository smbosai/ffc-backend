import { timingSafeEqual } from "node:crypto";
import { hasDatabase } from "@/db";
import { getAuth } from "./auth";

export interface Actor { id: string }

const isProd = () => process.env.NODE_ENV === "production";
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
  if (hasDatabase() && process.env.FFC_LEADS_AUTH_SECRET) {
    try {
      const s = await getAuth().api.getSession({ headers: req.headers });
      return s ? { id: s.user.id } : null;
    } catch {
      return null;
    }
  }
  if (!isProd() && same(token, DEV_TOKEN)) return { id: "dev" };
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
