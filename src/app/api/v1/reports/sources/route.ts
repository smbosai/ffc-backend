import { billedCents } from "@/lib/billing/ledger";
import { referralState } from "@/lib/practice/referral-state";
import { usingDatabase } from "@/lib/mode";
import { sourceReport } from "@/lib/reports/sources";
import { costReport, spendEntries } from "@/lib/reports/spend";
import { store } from "@/lib/store";
import { json, requireStaff, unauthorized, unavailable } from "@/lib/session";

// Counts and totals only: no lead ids, names or firm names leave this route. Money is for admins.
export async function GET(req: Request) {
  const down = unavailable(); if (down) return down;
  const actor = await requireStaff(req);
  if (!actor) return unauthorized(req);
  const rows = await Promise.all((await store.list({})).map(async (lead) => ({
    lead,
    referrals: (await store.referrals(lead.id)).map((r) => ({ ...r, acknowledged: Boolean(referralState(r.id).acknowledgedAt), revoked: Boolean(referralState(r.id).revokedAt), billedCents: billedCents(r.id) })),
  })));
  const money = actor.role === "admin";
  // Spend is kept in memory until the database step, so with a database there is no cost table at all (not a $0 one).
  const ads = money && !usingDatabase() ? { costs: costReport(rows, spendEntries()), spend: spendEntries() } : {};
  return json({ ok: true, money, tables: sourceReport(rows, money), ...ads });
}
