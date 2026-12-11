// THE one read behind the reports. Sample data walks the store and the in-memory referral facts; with a database it is
// one query each for leads, their referrals and their report audit rows (no per-lead round trips).
import { and, asc, eq, inArray } from "drizzle-orm";
import { db } from "../../db";
import { attorneys, auditEvents, referrals } from "../../db/schema";
import { billedCents } from "../billing/ledger";
import { usingDatabase } from "../mode";
import { referralState } from "../practice/referral-state";
import { iso, toReferral } from "../repo/rows";
import { store } from "../store";
import type { AuditEvent, Lead, Referral } from "../types";

/** Fees charged are not in the database yet (the ledger slice): show no money there rather than $0. */
export const billingKnown = () => !usingDatabase();

/** What the database step must hold on each referral for the reports to work. */
export interface ReferralFacts {
  acknowledgedAt: string | null; revokedAt: string | null;
  excused?: boolean; pausedBy?: "ffc" | "firm"; // taken back through no fault of the firm
  billedCents: number; // charged less credited
}
export type ReportReferral = Referral & ReferralFacts;
export interface ReportCase { lead: Lead; audit: AuditEvent[]; referrals: ReportReferral[] }

/** The only audit actions a report looks at. */
export const REPORT_ACTIONS = ["lead.rules_checked", "lead.queued", "lead.manual_mode", "lead.status_changed", "practice.outcome", "conversion.exported", "consent.pii_erased"] as const;

/** Leads created at or after `since` (all of them when empty), with their referrals and report audit rows. */
export async function reportCases(since = ""): Promise<ReportCase[]> {
  const leads = (await store.list({})).filter((l) => l.createdAt >= since);
  if (usingDatabase()) return fromDatabase(leads);
  return Promise.all(leads.map(async (lead) => ({
    lead,
    audit: (await store.audit(lead.id)).filter((e) => (REPORT_ACTIONS as readonly string[]).includes(e.action)),
    referrals: (await store.referrals(lead.id)).map((r) => {
      const s = referralState(r.id);
      return { ...r, acknowledgedAt: s.acknowledgedAt, revokedAt: s.revokedAt, excused: s.excused, pausedBy: s.pausedBy, billedCents: billedCents(r.id) };
    }),
  })));
}

async function fromDatabase(leads: Lead[]): Promise<ReportCase[]> {
  const ids = leads.map((l) => l.id);
  if (!ids.length) return [];
  const [refs, events] = await Promise.all([
    db().select({ r: referrals, firm: attorneys.firm }).from(referrals).innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId)).where(inArray(referrals.leadId, ids)).orderBy(asc(referrals.sentAt)),
    db().select().from(auditEvents).where(and(inArray(auditEvents.action, [...REPORT_ACTIONS]), inArray(auditEvents.leadId, ids))).orderBy(asc(auditEvents.at)),
  ]);
  const cases = new Map<string, ReportCase>(leads.map((lead) => [lead.id, { lead, audit: [], referrals: [] }]));
  for (const e of events) cases.get(e.leadId!)?.audit.push({ id: e.id, leadId: e.leadId, actor: e.actor, action: e.action as AuditEvent["action"], detail: e.detail, at: iso(e.at) });
  for (const { r, firm } of refs) cases.get(r.leadId)?.referrals.push({ ...toReferral(r, firm),
    acknowledgedAt: r.acknowledgedAt ? iso(r.acknowledgedAt) : null, revokedAt: r.revokedAt ? iso(r.revokedAt) : null,
    excused: r.excused, pausedBy: (r.pausedBy ?? undefined) as ReferralFacts["pausedBy"], billedCents: 0 });
  return [...cases.values()];
}
