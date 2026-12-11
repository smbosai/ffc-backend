import { store } from "@/lib/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";
import { calibration } from "@/lib/value/calibration";

// Counts only: no lead ids, names or firm names leave this route.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  if (!(await requireStaff(req))) return unauthorized(req);
  const rows = await Promise.all((await store.list({})).map(async (lead) => ({ lead, referrals: await store.referrals(lead.id) })));
  return json({ ok: true, ...calibration(rows) });
}
