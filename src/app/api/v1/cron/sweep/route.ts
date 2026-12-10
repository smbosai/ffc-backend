import { createHash, timingSafeEqual } from "node:crypto";
import { sweep } from "@/lib/routing/router";
import { json } from "@/lib/session";

const digest = (v: string) => createHash("sha256").update(v).digest();
/** Authorization: Bearer CRON_SECRET. Fails closed when the secret is not set. */
function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

// POST only. (Vercel Cron calls with GET: settle that before production, with the same secret check.)
export async function POST(req: Request) {
  if (!isCron(req)) return json({ ok: false, error: "unauthorized" }, 401);
  return json({ ok: true, released: await sweep() });
}
