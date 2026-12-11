// THE one read behind the reports. Sample data walks the store and the in-memory referral facts; with a database it is
// leads, their referrals and their report audit rows are read a page at a time (no per-lead round trips).
import { and, asc, eq, gt, gte, inArray, isNotNull, or, sql, type SQL } from "drizzle-orm";
import { db } from "../../db";
import type { Db } from "../repo/firm";
import { chargesByReferral } from "../repo/ledger";
import { attorneys, auditEvents, leads as leadTable, referrals } from "../../db/schema";
import { billedCents } from "../billing/ledger";
import { clickIdCutoff } from "../click-ids";
import { usingDatabase } from "../mode";
import { referralState } from "../practice/referral-state";
import { iso, toLead, toReferral } from "../repo/rows";
import { store } from "../store";
import { TEST_KEY } from "../test-lead";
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
export const REPORT_ACTIONS = ["lead.rules_checked", "lead.queued", "lead.manual_mode", "lead.status_changed", "practice.outcome", "conversion.exported", "consent.pii_erased"] as const;

// With a database these read the tables themselves, a page at a time by id, until there is nothing left. Never
// store.list: that is the inbox's view and stops at 500, which would make a report quietly wrong.
const PAGE = 500;
async function everyPage<T extends { id: string }>(page: (after: string | null) => Promise<T[]>): Promise<T[]> {
  const out: T[] = [];
  for (let after: string | null = null; ; ) {
    const rows = await page(after);
    out.push(...rows);
    if (rows.length < PAGE) return out;
    after = rows[rows.length - 1].id;
  }
}
// A go-live check (TEST lead) is in no report, export or call match.
const notTest = sql`(${leadTable.utm} ->> ${TEST_KEY}) is distinct from 'yes'`;
const leadRows = (where?: SQL) => everyPage((after) => db().select().from(leadTable).where(and(where, notTest, after ? gt(leadTable.id, after) : undefined)).orderBy(asc(leadTable.id)).limit(PAGE));

/** Every lead's number and date, from `since` on: what matching a call needs, and no more. */
export async function leadContacts(since = ""): Promise<{ id: string; phone: string; createdAt: string }[]> {
  if (!usingDatabase()) return (await store.list({})).filter((l) => l.createdAt >= since);
  const rows = await everyPage((after) => db().select({ id: leadTable.id, phone: leadTable.phone, createdAt: leadTable.createdAt }).from(leadTable)
    .where(and(since ? gte(leadTable.createdAt, new Date(since)) : undefined, notTest, after ? gt(leadTable.id, after) : undefined)).orderBy(asc(leadTable.id)).limit(PAGE));
  return rows.map((r) => ({ id: r.id, phone: r.phone, createdAt: iso(r.createdAt) }));
}

/** Leads created at or after `since` (all of them when empty), with their referrals and report audit rows. */
export async function reportCases(since = ""): Promise<ReportCase[]> {
  if (usingDatabase()) return fromDatabase((await leadRows(since ? gte(leadTable.createdAt, new Date(since)) : undefined)).map(toLead));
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

/**
 * For the conversion export: only people who have a click id still within its period, but every one of their requests
 * (any of them can rule the person out). Sample data hands back everything; the export filters either way.
 */
export async function clickCases(): Promise<ReportCase[]> {
  if (!usingDatabase()) return reportCases();
  const clicked = await leadRows(and(isNotNull(leadTable.clickIds), gte(leadTable.createdAt, clickIdCutoff())));
  const roots = [...new Set(clicked.map((r) => r.duplicateOf ?? r.id))];
  const rows = [];
  for (let i = 0; i < roots.length; i += PAGE) {
    const some = roots.slice(i, i + PAGE);
    rows.push(...(await leadRows(or(inArray(leadTable.id, some), inArray(leadTable.duplicateOf, some)))));
  }
  return fromDatabase(rows.map(toLead));
}

async function fromDatabase(leads: Lead[]): Promise<ReportCase[]> {
  const refs: { r: typeof referrals.$inferSelect; firm: string }[] = [], events: (typeof auditEvents.$inferSelect)[] = [];
  for (let i = 0; i < leads.length; i += PAGE) {
    const ids = leads.slice(i, i + PAGE).map((l) => l.id);
    const [someRefs, someEvents] = await Promise.all([
      db().select({ r: referrals, firm: attorneys.firm }).from(referrals).innerJoin(attorneys, eq(attorneys.id, referrals.attorneyId)).where(inArray(referrals.leadId, ids)).orderBy(asc(referrals.sentAt)),
      db().select().from(auditEvents).where(and(inArray(auditEvents.action, [...REPORT_ACTIONS]), inArray(auditEvents.leadId, ids))).orderBy(asc(auditEvents.at)),
    ]);
    refs.push(...someRefs); events.push(...someEvents);
  }
  // Money comes from the ledger: what was charged less what was credited (credits are negative rows; void rows do not count).
  const billed = new Map<string, number>();
  for (let i = 0; i < refs.length; i += PAGE)
    for (const [id, rows] of await chargesByReferral(db() as unknown as Db, refs.slice(i, i + PAGE).map((x) => x.r.id)))
      billed.set(id!, rows.filter((c) => c.status !== "void").reduce((n, c) => n + c.amountCents, 0));
  const cases = new Map<string, ReportCase>(leads.map((lead) => [lead.id, { lead, audit: [], referrals: [] }]));
  for (const e of events) cases.get(e.leadId!)?.audit.push({ id: e.id, leadId: e.leadId, actor: e.actor, action: e.action as AuditEvent["action"], detail: e.detail, at: iso(e.at) });
  for (const { r, firm } of refs) cases.get(r.leadId)?.referrals.push({ ...toReferral(r, firm),
    acknowledgedAt: r.acknowledgedAt ? iso(r.acknowledgedAt) : null, revokedAt: r.revokedAt ? iso(r.revokedAt) : null,
    excused: r.excused, pausedBy: (r.pausedBy ?? undefined) as ReferralFacts["pausedBy"], billedCents: billed.get(r.id) ?? 0 });
  return [...cases.values()];
}
