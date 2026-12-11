import { db } from "@/db";
import { usingDatabase } from "@/lib/mode";
import { purgeExpired } from "@/lib/retention";
import { purgeCalls } from "@/lib/calls";
import { isCron, json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Daily: removes ad click ids past their period, who made old tracked calls and, with a database, expired working rows.
// Safe to run twice. Must be scheduled at deploy.
const run = async () => json({ ok: true, purgedClickIds: await store.purgeClickIds(), calls: await purgeCalls(), ...(usingDatabase() ? { purged: await purgeExpired(db()) } : {}) });
const denied = () => json({ ok: false, error: "unauthorized" }, 401);

export async function GET(req: Request) {
  return unavailable() ?? (isCron(req) ? run() : denied());
}
export async function POST(req: Request) {
  return unavailable() ?? (isCron(req) ? run() : denied());
}
