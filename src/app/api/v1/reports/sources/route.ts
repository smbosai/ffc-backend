import { billedCents } from "@/lib/billing/ledger";
import { referralState } from "@/lib/practice/referral-state";
import { sourceReport } from "@/lib/reports/sources";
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
  return json({ ok: true, money, tables: sourceReport(rows, money) });
}
