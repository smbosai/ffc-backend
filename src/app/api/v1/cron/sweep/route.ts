import { createHash, timingSafeEqual } from "node:crypto";
import { practicesOn } from "@/lib/practice/store";
import { sweep } from "@/lib/routing/router";
import { json } from "@/lib/session";

const digest = (v: string) => createHash("sha256").update(v).digest();
/** Authorization: Bearer CRON_SECRET. Fails closed when the secret is not set. */
function isCron(req: Request): boolean {
  const secret = process.env.CRON_SECRET;
  return Boolean(secret) && timingSafeEqual(digest(req.headers.get("authorization") ?? ""), digest(`Bearer ${secret}`));
}

async function run() {
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404); // sample mode only until reviewed
  const res = json({ ok: true, released: await sweep() });
  res.headers.set("cache-control", "no-store");
  return res;
}
const denied = () => json({ ok: false, error: "unauthorized" }, 401);

// Vercel Cron sends GET; the secret is the protection. Safe to run twice.
export async function GET(req: Request) {
  return isCron(req) ? run() : denied();
}
export async function POST(req: Request) {
  return isCron(req) ? run() : denied();
}
