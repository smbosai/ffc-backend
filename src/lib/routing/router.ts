// Qualify then assign. SAMPLE MODE ONLY for now: the extra attorney fields and the timestamps live in memory, so no
// database migration happens before the design is reviewed. With a database nothing here runs.
import { creditOnWithdraw } from "../billing/ledger";
import { sweepFollowUps } from "../messaging/followups";
import { usingDatabase } from "../mode";
import { moveError } from "../moves";
import { matchAttorneys } from "../referrals";
import { pauses, resumeDue, type Pause } from "../receiving";
import { isMinor, isThirdParty } from "../qualifier/keywords";
import { isLiveReferral, store } from "../store";
import type { Attorney, Lead } from "../types";
import { isLive } from "../types";
import { ACK_WINDOW_MS, referralState } from "../practice/referral-state";
import { qualify, RULES_VERSION, type Outcome } from "./qualify";

export const MAX_ASSIGNMENTS_PER_HOUR = 60; // a flood goes to the staff queue, not to firms
export const MAX_REASSIGNMENTS = 2;
export interface Profile { capacity: number; licenseVerified: boolean } // pausing is in ../receiving
export interface Routing {
  leadId: string; submittedAt: string; qualifiedAt: string | null; assignedAt: string | null; acknowledgedAt: string | null;
  outcome: Outcome | "error"; reasons: string[]; attorneyId: string; firm: string; queue: string; // queue "" = not waiting for staff
  reassigned: number;
}

const DEFAULT_PROFILE: Profile = { capacity: 20, licenseVerified: false }; // an unverified firm never gets auto-assigned
const SAMPLE_PROFILES: Record<string, Profile> = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`sample-attorney-${n}`, { capacity: n === 3 ? 1 : 20, licenseVerified: true }]));

const g = globalThis as unknown as { __ffcRouting?: { records: Map<string, Routing>; profiles: Map<string, Profile>; last: Map<string, number>; times: number[]; seq: number; pending: Set<string> } };
const state = () => (g.__ffcRouting ??= { records: new Map(), profiles: new Map(Object.entries(SAMPLE_PROFILES)), last: new Map(), times: [], seq: 0, pending: new Set() });

/** Auto-assign switch: on only for a local sample-data dev server. Production stays OFF until Carlos and counsel approve. */
export const autoAssignOn = () => !usingDatabase() && process.env.NODE_ENV === "development";
export const profileOf = (id: string) => state().profiles.get(id) ?? DEFAULT_PROFILE;
export const setProfile = (id: string, p: Profile) => { state().profiles.set(id, p); };
export const routingRecords = () => [...state().records.values()];

async function openReferrals(attorneyId: string, leads: Lead[]): Promise<number> {
  let n = 0;
  for (const l of leads) if (l.status === "sent_to_attorney" && (await store.referrals(l.id)).some((r) => r.attorneyId === attorneyId && (r.outcome === "pending" || r.outcome === "accepted") && !referralState(r.id).revokedAt)) n++;
  return n;
}

/** Eligible firms, least recently assigned first (round-robin). */
export async function candidates(lead: Lead): Promise<Attorney[]> {
  const leads = await store.list({});
  const ok: Attorney[] = [];
  for (const a of matchAttorneys(await store.attorneys(), lead)) { // active + receiving + state + language + practice + city
    const p = profileOf(a.id);
    if (p.licenseVerified && (await openReferrals(a.id, leads)) < p.capacity) ok.push(a);
  }
  return ok.sort((x, y) => (state().last.get(x.id) ?? 0) - (state().last.get(y.id) ?? 0) || x.id.localeCompare(y.id));
}

const toQueue = async (r: Routing, why: string) => {
  r.queue = why;
  await store.record({ leadId: r.leadId, actor: "system:router", action: "lead.queued", detail: { why, reasons: r.reasons.join(",") } });
  return r;
};

/** Runs once per lead. Never throws and never drops: anything not assigned ends in the staff queue with a reason. */
/** A second request can complete the first one, while no firm has the case: empty answers only, then qualify and route it. */
async function feedFirst(dup: Lead) {
  const members = await store.caseOf(dup.id);
  const first = members.find((x) => x.id === dup.duplicateOf);
  if (!first || dup.spamSuspect || (first.status !== "new" && first.status !== "qualified")) return;
  for (const m of members) if ((await store.referrals(m.id)).some(isLiveReferral)) return;
  // What needs a person is not copied over silently: the first lead waits for staff.
  const check = dup.represented === "yes" && first.represented === "no" ? "says they have a lawyer"
    : isMinor(dup.description) || isThirdParty(dup.description) ? "may be about a minor or another person" : "";
  if (check) {
    await store.addNote(first.id, "system", `URGENT: a second request from this person ${check}. Check before sending this one.`);
    return;
  }
  if ((await store.fillFromDuplicate(first.id, dup.id)).length && first.status === "new") await reprocess(first.id);
}

export async function processLead(leadId: string): Promise<Routing | null> {
  const s = state();
  const lead = await store.get(leadId);
  if (!lead || s.records.has(leadId)) return s.records.get(leadId) ?? null;
  const r: Routing = { leadId, submittedAt: lead.createdAt, qualifiedAt: null, assignedAt: null, acknowledgedAt: null, outcome: "error", reasons: [], attorneyId: "", firm: "", queue: "", reassigned: 0 };
  s.records.set(leadId, r); // claimed before any await below, so a second run does nothing
  try {
    if (lead.duplicateOf) await feedFirst(lead);
    const q = qualify(lead);
    r.outcome = q.outcome; r.reasons = q.reasons;
    await store.record({ leadId, actor: "system:rules", action: "lead.rules_checked", detail: { version: RULES_VERSION, outcome: q.outcome, reasons: q.reasons.join(",") } });
    if (lead.duplicateOf) return await toQueue(r, "duplicate"); // never sent itself: the first lead of this person leads
    if (q.outcome !== "qualified") return await toQueue(r, q.outcome);
    if (moveError(lead, "qualified", "system") || (await store.setStatus(leadId, "qualified", "system:rules", "new")) === "conflict") return await toQueue(r, "staff_got_there_first");
    r.qualifiedAt = new Date().toISOString();

    return await assign(r);
  } catch {
    r.outcome = "error";
    return await toQueue(r, "error").catch(() => r);
  }
}

/** New answers arrived: look again at a lead still waiting in the staff queue. The clock restarts at the answers. */
export async function reprocess(leadId: string): Promise<Routing | null> {
  const r = state().records.get(leadId);
  if (r && (!r.queue || r.assignedAt)) return r; // assigned, or being processed right now
  state().records.delete(leadId);
  const out = await processLead(leadId);
  if (out && r) out.submittedAt = new Date(Date.now()).toISOString();
  return out;
}

/** Give a qualified lead to the next eligible firm that has not had it yet, through the same guards as a manual referral. */
async function assign(r: Routing): Promise<Routing> {
  const s = state();
  s.times = s.times.filter((t) => Date.now() - t < 3600_000);
  if (s.times.length >= MAX_ASSIGNMENTS_PER_HOUR) return toQueue(r, "assignment_limit");
  const had = await store.referrals(r.leadId);
  if (had.some((x) => isLive(x.outcome))) return toQueue(r, "already_referred"); // a firm holds it: staff decide
  const tried = new Set(had.map((x) => x.attorneyId));
  const lead = (await store.get(r.leadId))!;
  // A related lead (likely the same crash) goes to the firm already holding the other one, when that firm fits.
  const theirs = new Set<string>();
  if (lead.relatedTo) for (const m of await store.caseOf(lead.relatedTo)) for (const x of await store.referrals(m.id)) if (isLiveReferral(x)) theirs.add(x.attorneyId);
  const firms = (await candidates(lead)).filter((x) => !tried.has(x.id)).sort((a, b) => Number(theirs.has(b.id)) - Number(theirs.has(a.id)));
  for (const a of firms) {
    s.last.set(a.id, ++s.seq); // take the turn before awaiting
    const ref = await store.refer(r.leadId, a.id, "system:router", { fields: null, method: "portal", note: `auto-assigned (${RULES_VERSION})` });
    if (typeof ref === "string") continue;
    r.assignedAt ??= ref.sentAt; r.attorneyId = a.id; r.firm = a.firm; r.queue = ""; s.times.push(Date.now());
    await store.record({ leadId: r.leadId, actor: "system:router", action: "lead.assigned", detail: { attorneyId: a.id, version: RULES_VERSION } });
    return r;
  }
  return toQueue(r, "no_eligible_firm");
}

/**
 * Take a referral away from a firm (no answer in time, or declined). The firm loses access at once. An automatic
 * assignment moves on to the next firm; otherwise, or after MAX_REASSIGNMENTS, the lead goes back to staff.
 */
export async function release(referralId: string, leadId: string, why: "expired" | "declined", cause: string = why): Promise<boolean> {
  const st = referralState(referralId);
  if (st.revokedAt) return false;
  st.revokedAt = new Date(Date.now()).toISOString(); // claimed before any await
  const taken = await store.setReferralOutcome(referralId, why, "system:router");
  await store.record({ leadId, actor: "system:router", action: "practice.revoked", detail: { referralId, attorneyId: taken?.attorneyId ?? "", why: cause } });
  const others = (await store.referrals(leadId)).some((x) => x.id !== referralId && !referralState(x.id).revokedAt);
  if (others) return true; // staff also sent it elsewhere
  const r = state().records.get(leadId);
  if (r) {
    r.attorneyId = ""; r.firm = ""; r.acknowledgedAt = null;
    if (r.reassigned < MAX_REASSIGNMENTS) {
      r.reassigned++;
      await assign(r);
      if (!r.queue) return true;
    } else await toQueue(r, "reassignments_exhausted");
  }
  const lead = await store.get(leadId);
  if (lead && !moveError(lead, "qualified", "system")) await store.setStatus(leadId, "qualified", "system:router", "sent_to_attorney");
  return true;
}

/** Staff moved the lead out of Sent/Signed: every firm holding it loses access for good. No automatic reassignment. */
export async function withdraw(leadId: string, actor: string, detail: Record<string, string>): Promise<number> {
  let n = 0;
  for (const ref of await store.referrals(leadId)) {
    const st = referralState(ref.id);
    if (st.revokedAt) continue;
    st.revokedAt = new Date(Date.now()).toISOString(); // claimed before any await
    await store.setReferralOutcome(ref.id, "withdrawn", actor);
    await creditOnWithdraw(ref, detail.reason ?? "", actor);
    await store.record({ leadId, actor, action: "practice.revoked", detail: { ...detail, referralId: ref.id, attorneyId: ref.attorneyId } });
    n++;
  }
  const r = state().records.get(leadId);
  if (r) Object.assign(r, { attorneyId: "", firm: "", acknowledgedAt: null, reasons: [], queue: "released_by_staff" });
  return n;
}

/** Switch a firm's lead assignment OFF. Referrals it has not acknowledged go back to routing at once. */
export async function pauseFirm(attorneyId: string, pause: Omit<Pause, "at">, actor: string): Promise<number> {
  pauses().set(attorneyId, { ...pause, at: new Date(Date.now()).toISOString() }); // first, so nothing new is assigned meanwhile
  await store.record({ leadId: null, actor, action: "firm.paused", detail: { attorneyId, by: pause.by, reason: pause.reason, resumeOn: pause.resumeOn } });
  let released = 0;
  for (const l of await store.list({ status: "sent_to_attorney" }))
    for (const ref of await store.referrals(l.id))
      if (ref.attorneyId === attorneyId && ref.outcome === "pending" && !referralState(ref.id).acknowledgedAt && (await release(ref.id, l.id, "expired", "firm_paused"))) released++;
  return released;
}

export async function resumeFirm(attorneyId: string, actor: string, why = "switched_on"): Promise<void> {
  if (!pauses().delete(attorneyId)) return;
  await store.record({ leadId: null, actor, action: "firm.resumed", detail: { attorneyId, why } });
}

export function acknowledged(leadId: string, at: string) {
  const r = state().records.get(leadId);
  if (r) r.acknowledgedAt = at;
}

/** Intake notes the lead here first, so the sweeper can retry it if processing never ran. */
export const expect = (leadId: string) => { state().pending.add(leadId); };

/** The once-a-minute job: retry unprocessed leads, take back unanswered automatic assignments. Safe to run twice. */
export async function sweep(now: number = Date.now()): Promise<number> {
  for (const [id, pause] of [...pauses()]) if (resumeDue(pause, now)) await resumeFirm(id, "system:router", "resume_date");
  await sweepFollowUps(now);
  for (const id of [...state().pending]) { await processLead(id); state().pending.delete(id); }
  let released = 0;
  for (const l of await store.list({ status: "sent_to_attorney" }))
    for (const ref of await store.referrals(l.id)) {
      const st = referralState(ref.id);
      if (ref.sentBy === "system:router" && !st.acknowledgedAt && !st.revokedAt && now - Date.parse(ref.sentAt) > ACK_WINDOW_MS && (await release(ref.id, l.id, "expired"))) released++;
    }
  return released;
}

const timer = globalThis as unknown as { __ffcSweeper?: ReturnType<typeof setInterval> };
/** Sample mode has no cron, so the dev server runs the sweeper itself. */
export function startSweeper() {
  if (autoAssignOn()) timer.__ffcSweeper ??= setInterval(() => void sweep().catch(() => {}), 60_000);
}

/** Median and 90th percentile of submit -> assigned, in seconds. */
export function assignStats(records: Routing[]): { n: number; median: number; p90: number } | null {
  const s = records.filter((r) => r.assignedAt).map((r) => (Date.parse(r.assignedAt!) - Date.parse(r.submittedAt)) / 1000).sort((a, b) => a - b);
  if (!s.length) return null;
  const at = (p: number) => Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] * 10) / 10;
  return { n: s.length, median: at(0.5), p90: at(0.9) };
}
