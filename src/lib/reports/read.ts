// THE one read behind the reports. Today it walks the store and the in-memory referral facts. The database version
// replaces only this file: one query each for leads, their referrals and their audit rows (no per-lead round trips).
import { billedCents } from "../billing/ledger";
import { referralState } from "../practice/referral-state";
import { store } from "../store";
import type { AuditEvent, Lead, Referral } from "../types";

/** What the database step must hold on each referral for the reports to work. */
export interface ReferralFacts {
  acknowledgedAt: string | null; revokedAt: string | null;
  excused?: boolean; pausedBy?: "ffc" | "firm"; // taken back through no fault of the firm
  billedCents: number; // charged less credited
}
export type ReportReferral = Referral & ReferralFacts;
export interface ReportCase { lead: Lead; audit: AuditEvent[]; referrals: ReportReferral[] }

/** The only audit actions a report looks at. */
export const REPORT_ACTIONS = ["lead.rules_checked", "lead.queued", "lead.manual_mode", "lead.status_changed", "practice.outcome"] as const;

/** Leads created at or after `since` (all of them when empty), with their referrals and report audit rows. */
export async function reportCases(since = ""): Promise<ReportCase[]> {
  const leads = (await store.list({})).filter((l) => l.createdAt >= since);
  return Promise.all(leads.map(async (lead) => ({
    lead,
    audit: (await store.audit(lead.id)).filter((e) => (REPORT_ACTIONS as readonly string[]).includes(e.action)),
    referrals: (await store.referrals(lead.id)).map((r) => {
      const s = referralState(r.id);
      return { ...r, acknowledgedAt: s.acknowledgedAt, revokedAt: s.revokedAt, excused: s.excused, pausedBy: s.pausedBy, billedCents: billedCents(r.id) };
    }),
  })));
}
