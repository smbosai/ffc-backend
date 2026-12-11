import { allCalls, CALL_CHANNELS, callIsFrom } from "@/lib/calls";
import { usingDatabase } from "@/lib/mode";
import { reportCases } from "@/lib/reports/read";
import { sourceReport } from "@/lib/reports/sources";
import { costReport, spendEntries } from "@/lib/reports/spend";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Counts and totals only: no lead ids, names or firm names leave this route. Money is for admins.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const rows = (await reportCases()).map(({ lead, referrals }) => ({ lead, referrals: referrals.map((r) => ({ ...r, acknowledged: Boolean(r.acknowledgedAt), revoked: Boolean(r.revokedAt) })) }));
  const money = actor.role === "admin";
  // Spend is kept in memory until the database step, so with a database there is no cost table at all (not a $0 one).
  const calls = usingDatabase() ? [] : allCalls();
  const ads = money && !usingDatabase() ? { costs: costReport(rows, spendEntries(), calls), spend: spendEntries() } : {};
  const callCounts = CALL_CHANNELS.map((channel) => {
    const of = calls.filter((c) => c.channel === channel), matched = of.filter((c) => rows.some((r) => callIsFrom(c, r.lead))).length;
    return { channel, calls: of.length, matched };
  }).filter((c) => c.calls);
  return json({ ok: true, money, tables: sourceReport(rows, money, calls), calls: callCounts, ...ads });
}
