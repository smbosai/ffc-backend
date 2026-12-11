// Speed to lead: how fast a request reaches a firm, and what firms say when they do not sign it. Counts and times
// only: no names or contact details. One case per person (a duplicate is never sent itself).
import { NOT_SIGNED_REASONS } from "../messaging/outcomes";
import { referralState } from "../practice/referral-state";
import { PRACTICES } from "../practices";
import { store } from "../store";
import type { AuditEvent, Lead, Referral } from "../types";
import { marketingChannel } from "./sources";
import { MISS_REASONS, type MissReason, type Share, type SpeedRow, type Times } from "./speed-labels";

export { MISS_REASONS };

export const ASSIGN_TARGET_S = 90;
export const ACK_TARGET_S = 15 * 60;
export const DAY_ZONE = "America/New_York";

export interface SpeedCase {
  lead: Lead;
  audit: AuditEvent[];
  referrals: (Referral & { acknowledgedAt: string | null; revokedAt: string | null })[];
}

export async function speedCases(): Promise<SpeedCase[]> {
  return Promise.all((await store.list({})).map(async (lead) => ({
    lead,
    audit: await store.audit(lead.id),
    referrals: (await store.referrals(lead.id)).map((r) => ({ ...r, acknowledgedAt: referralState(r.id).acknowledgedAt, revokedAt: referralState(r.id).revokedAt })),
  })));
}

export function times(values: number[]): Times | null {
  if (!values.length) return null;
  const s = [...values].sort((a, b) => a - b);
  const at = (p: number) => Math.round(s[Math.ceil(p * s.length) - 1]);
  return { n: s.length, median: at(0.5), p90: at(0.9) };
}

const secs = (from: string, to: string) => Math.max(0, (Date.parse(to) - Date.parse(from)) / 1000);
const first = (list: (string | null | undefined)[]) => list.filter((x): x is string => Boolean(x)).sort()[0] ?? null;
const day = (iso: string) => new Intl.DateTimeFormat("en-CA", { timeZone: DAY_ZONE }).format(new Date(iso));
const week = (iso: string) => { const d = new Date(`${day(iso)}T00:00:00Z`); d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7)); return `Week of ${d.toISOString().slice(0, 10)}`; };
const practice = (l: Lead) => PRACTICES.find((p) => p.slug === l.source.practice)?.name ?? "Not recorded";
const BY_LEAD = { State: (l: Lead) => l.state || "Not recorded", Practice: practice, Source: marketingChannel };

/** What the rules said the first time they looked. */
const rulesSaid = (c: SpeedCase) => c.audit.filter((e) => e.action === "lead.rules_checked").sort((a, b) => a.at.localeCompare(b.at))[0]?.detail;

function missReason(c: SpeedCase): MissReason {
  if (c.lead.spamSuspect || String(rulesSaid(c)?.reasons ?? "").includes("possible_spam")) return "spam_hold";
  const why = String(c.audit.filter((e) => e.action === "lead.queued").sort((a, b) => a.at.localeCompare(b.at))[0]?.detail.why ?? "");
  const known: Record<string, MissReason> = { needs_review: "needs_review", waiting_for_open: "closed", no_eligible_firm: "no_firm", assignment_limit: "limit", staff_got_there_first: "staff", error: "error" };
  return known[why] ?? (c.referrals.length ? "slow" : "not_routed");
}

interface Measured {
  lead: Lead;
  qualified: number | null; assigned: number | null; ack: number | null; outcome: number | null; // seconds from submit
  within90: boolean | null; within15: boolean | null; // null = still in time, or never assigned
}

function measure(c: SpeedCase, now: string): Measured {
  const from = c.lead.createdAt;
  const qualifiedAt = first(c.audit.filter((e) => e.action === "lead.status_changed" && e.detail.to === "qualified").map((e) => e.at));
  const assignedAt = first(c.referrals.map((r) => r.sentAt));
  const ackAt = first(c.referrals.map((r) => r.acknowledgedAt));
  const outcomeAt = first(c.audit.filter((e) => e.action === "practice.outcome").map((e) => e.at));
  const since = (at: string | null) => (at ? secs(from, at) : null);
  const assigned = since(assignedAt);
  const waited = assigned ?? secs(from, now);
  return {
    lead: c.lead, qualified: since(qualifiedAt), assigned, ack: since(ackAt), outcome: since(outcomeAt),
    within90: assigned !== null && assigned <= ASSIGN_TARGET_S ? true : waited > ASSIGN_TARGET_S ? false : null,
    within15: !assignedAt ? null : ackAt && secs(assignedAt, ackAt) <= ACK_TARGET_S ? true : secs(assignedAt, ackAt ?? now) > ACK_TARGET_S ? false : null,
  };
}

const share = (list: (boolean | null)[]): Share => ({ hit: list.filter((x) => x === true).length, of: list.filter((x) => x !== null).length });
const some = (list: (number | null)[]) => times(list.filter((x): x is number => x !== null));
const row = (key: string, list: Measured[]): SpeedRow => ({
  key, leads: list.length, within90: share(list.map((m) => m.within90)), within15: share(list.map((m) => m.within15)),
  toAssign: some(list.map((m) => m.assigned)), toAck: some(list.map((m) => m.ack)), toOutcome: some(list.map((m) => m.outcome)),
});
function grouped<T>(list: T[], keyOf: (x: T) => string): [string, T[]][] {
  const out = new Map<string, T[]>();
  for (const x of list) out.set(keyOf(x), [...(out.get(keyOf(x)) ?? []), x]);
  return [...out];
}

/** Per firm, each referral counts on its own: the 15 minutes run from when that firm got it. */
function firmRows(cases: SpeedCase[], now: string): SpeedRow[] {
  const all = cases.flatMap((c) => {
    const opened = first(c.referrals.map((r) => r.sentAt));
    const outcomes = c.audit.filter((e) => e.action === "practice.outcome");
    return c.referrals.map((r) => {
      const outcomeAt = first(outcomes.filter((e) => e.detail.referralId === r.id).map((e) => e.at));
      const took = secs(c.lead.createdAt, r.sentAt);
      // Taken back inside the window with no answer: we ended it, so it is not the firm's miss.
      const open = !r.acknowledgedAt && r.revokedAt && secs(r.sentAt, r.revokedAt) < ACK_TARGET_S;
      const waited = secs(r.sentAt, r.acknowledgedAt ?? now);
      return {
        firm: r.firm,
        within90: r.sentAt === opened ? took <= ASSIGN_TARGET_S : null,
        within15: open ? null : r.acknowledgedAt && waited <= ACK_TARGET_S ? true : waited > ACK_TARGET_S ? false : null,
        assigned: r.sentAt === opened ? took : null,
        ack: r.acknowledgedAt ? secs(c.lead.createdAt, r.acknowledgedAt) : null,
        outcome: outcomeAt ? secs(c.lead.createdAt, outcomeAt) : null,
      };
    });
  });
  return grouped(all, (x) => x.firm).map(([key, l]) => ({
    key, leads: l.length, within90: share(l.map((x) => x.within90)), within15: share(l.map((x) => x.within15)),
    toAssign: some(l.map((x) => x.assigned)), toAck: some(l.map((x) => x.ack)), toOutcome: some(l.map((x) => x.outcome)),
  })).sort((a, b) => b.leads - a.leads || a.key.localeCompare(b.key));
}

export interface Feedback { key: string; signed: number; notSigned: number; reasons: { label: string; n: number }[] }

/** What firms reported, by where the case came from: for tuning the rules and the marketing. */
function feedback(cases: SpeedCase[]): Record<string, Feedback[]> {
  const said = cases.flatMap((c) => c.audit.filter((e) => e.action === "practice.outcome" && (e.detail.update === "signed" || e.detail.update === "not_signed"))
    .map((e) => ({ lead: c.lead, signed: e.detail.update === "signed", reason: String(e.detail.reason ?? "") })));
  return Object.fromEntries(Object.entries(BY_LEAD).map(([name, keyOf]) => [name, grouped(said, (x) => keyOf(x.lead)).map(([key, l]) => ({
    key, signed: l.filter((x) => x.signed).length, notSigned: l.filter((x) => !x.signed).length,
    reasons: grouped(l.filter((x) => !x.signed), (x) => x.reason).map(([r, of]) => ({ label: NOT_SIGNED_REASONS[r as keyof typeof NOT_SIGNED_REASONS] ?? "Not given", n: of.length })).sort((a, b) => b.n - a.n),
  })).sort((a, b) => b.notSigned - a.notSigned || a.key.localeCompare(b.key))]));
}

/** `days` = requests submitted in the last that many days. */
export function speedReport(all: SpeedCase[], days: number, now: Date = new Date()) {
  const recent = all.filter((c) => now.getTime() - Date.parse(c.lead.createdAt) <= days * 86_400_000);
  const duplicates = recent.filter((c) => c.lead.duplicateOf).length;
  // A request the rules turned away (they have a lawyer, state not covered) was never meant for a firm.
  const away = (c: SpeedCase) => !c.referrals.length && rulesSaid(c)?.outcome === "not_qualified";
  const turnedAway = recent.filter((c) => !c.lead.duplicateOf && away(c)).length;
  const cases = recent.filter((c) => !c.lead.duplicateOf && !away(c));
  const at = now.toISOString();
  const measured = cases.map((c) => ({ c, m: measure(c, at) }));
  const m = measured.map((x) => x.m);
  const stage = (label: string, from: (x: Measured) => number | null, to: (x: Measured) => number | null) => ({
    label,
    step: some(m.map((x) => { const a = from(x), b = to(x); return a === null || b === null ? null : Math.max(0, b - a); })),
    sinceSubmit: some(m.map(to)),
  });
  const byDate = (keyOf: (iso: string) => string) => grouped(m, (x) => keyOf(x.lead.createdAt)).map(([k, l]) => row(k, l)).sort((a, b) => b.key.localeCompare(a.key));
  return {
    total: row("All", m),
    excluded: { duplicates, turnedAway },
    stages: [
      stage("Submitted to qualified", () => 0, (x) => x.qualified),
      stage("Qualified to assigned", (x) => x.qualified, (x) => x.assigned),
      stage("Assigned to firm acknowledged", (x) => x.assigned, (x) => x.ack),
      stage("Acknowledged to first firm update", (x) => x.ack, (x) => x.outcome),
    ],
    groups: {
      Day: byDate(day), Week: byDate(week),
      ...Object.fromEntries(Object.entries(BY_LEAD).map(([name, keyOf]) => [name, grouped(m, (x) => keyOf(x.lead)).map(([k, l]) => row(k, l)).sort((a, b) => b.leads - a.leads || a.key.localeCompare(b.key))])),
      Firm: firmRows(cases, at),
    } as Record<string, SpeedRow[]>,
    missed: measured.filter((x) => x.m.within90 === false).sort((a, b) => b.c.lead.createdAt.localeCompare(a.c.lead.createdAt))
      .map(({ c, m: x }) => ({ leadId: c.lead.id, at: c.lead.createdAt, state: c.lead.state, type: practice(c.lead), reason: missReason(c), assignedAfter: x.assigned === null ? null : Math.round(x.assigned) })),
    feedback: feedback(cases),
  };
}
export type SpeedReport = ReturnType<typeof speedReport>;
