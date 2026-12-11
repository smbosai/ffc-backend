import { reportCases } from "@/lib/reports/read";
import { sourceReport } from "@/lib/reports/sources";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Counts and totals only: no lead ids, names or firm names leave this route. Money is for admins.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const rows = (await reportCases()).map(({ lead, referrals }) => ({ lead, referrals: referrals.map((r) => ({ ...r, acknowledged: Boolean(r.acknowledgedAt), revoked: Boolean(r.revokedAt) })) }));
  const money = actor.role === "admin";
  return json({ ok: true, money, tables: sourceReport(rows, money) });
}
