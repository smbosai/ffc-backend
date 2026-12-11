import { isSmoke, json, unavailable } from "@/lib/session";
import { store } from "@/lib/store";

// For scripts/smoke.mjs: did that test submission land here? Reads only, and only ever a TEST lead: no real lead and no
// personal detail can be asked for. 404 while the smoke token is not set.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!isSmoke(req.headers.get("x-ffc-smoke"))) return json({ ok: false, error: "not_found" }, 404);
  const key = new URL(req.url).searchParams.get("submission") ?? "";
  const lead = /^smoke-[A-Za-z0-9-]{8,80}$/.test(key) ? await store.testLead(key) : null;
  return json({ ok: true, found: Boolean(lead), ...(lead ? { status: lead.status, receivedAt: lead.createdAt } : {}) });
}
