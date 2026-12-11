import { allCalls, CALL_CHANNELS, callIndex } from "@/lib/calls";
import { billingKnown, reportCases } from "@/lib/reports/read";
import { sourceReport } from "@/lib/reports/sources";
import { costReport, spendEntries } from "@/lib/reports/spend";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Counts and totals only: no lead ids, names or firm names leave this route. Money is for admins.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const rows = (await reportCases()).map(({ lead, referrals }) => ({ lead, referrals: referrals.map((r) => ({ ...r, acknowledged: Boolean(r.acknowledgedAt), revoked: Boolean(r.revokedAt) })) }));
  const admin = actor.role === "admin", billing = billingKnown();
  const calls = await allCalls(), of = callIndex(calls);
  const matched = new Set(rows.flatMap((r) => of(r.lead).map((c) => c.id)));
  const spend = admin ? await spendEntries() : [];
  const ads = admin ? { costs: costReport(rows, spend, calls, billing), spend, billing } : {};
  const callCounts = CALL_CHANNELS.map((channel) => {
    const those = calls.filter((c) => c.channel === channel);
    return { channel, calls: those.length, matched: those.filter((c) => matched.has(c.id)).length };
  }).filter((c) => c.calls);
  const money = admin && billing;
  return json({ ok: true, money, tables: sourceReport(rows, money, calls), calls: callCounts, ...ads });
}
