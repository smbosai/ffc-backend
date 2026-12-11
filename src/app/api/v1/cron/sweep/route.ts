import { runDbSweep } from "@/lib/alerts/db-sweep";
import { usingDatabase } from "@/lib/mode";
import { practicesOn } from "@/lib/practice/store";
import { sweep } from "@/lib/routing/router";
import { isCron, json } from "@/lib/session";

async function run() {
  if (usingDatabase()) return json({ ok: true, ...(await runDbSweep()) });
  if (!practicesOn()) return json({ ok: false, error: "not_available" }, 404); // sample mode only until reviewed
  return json({ ok: true, released: await sweep() }); // json() sends cache-control: no-store
}
const denied = () => json({ ok: false, error: "unauthorized" }, 401);

// Vercel Cron sends GET; the secret is the protection. Safe to run twice.
export async function GET(req: Request) {
  return isCron(req) ? run() : denied();
}
export async function POST(req: Request) {
  return isCron(req) ? run() : denied();
}
