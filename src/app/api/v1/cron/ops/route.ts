import { runChecks } from "@/lib/ops/health";
import { beat } from "@/lib/ops/state";
import { isCron, json, unavailable } from "@/lib/session";

// Every minute: look for lost-lead trouble and alert staff. Safe to run twice.
async function run() {
  await beat("ops"); // first, so the health page shows the cron is alive even if a check fails
  return json({ ok: true, ...(await runChecks()) });
}
const denied = () => json({ ok: false, error: "unauthorized" }, 401);

export async function GET(req: Request) {
  return unavailable() ?? (isCron(req) ? run() : denied());
}
export async function POST(req: Request) {
  return unavailable() ?? (isCron(req) ? run() : denied());
}
