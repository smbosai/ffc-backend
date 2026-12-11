import { isCron, json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// Daily: removes ad click ids older than the retention period. Safe to run twice. Must be scheduled at deploy.
const run = async () => json({ ok: true, purgedClickIds: await store.purgeClickIds() });
const denied = () => json({ ok: false, error: "unauthorized" }, 401);

export async function GET(req: Request) {
  return unavailable() ?? (isCron(req) ? run() : denied());
}
export async function POST(req: Request) {
  return unavailable() ?? (isCron(req) ? run() : denied());
}
