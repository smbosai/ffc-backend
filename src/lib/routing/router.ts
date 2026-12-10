// Qualify then assign. SAMPLE MODE ONLY for now: the extra attorney fields and the timestamps live in memory, so no
// database migration happens before the design is reviewed. With a database nothing here runs.
import { usingDatabase } from "../mode";
import { moveError } from "../moves";
import { matchAttorneys } from "../referrals";
import { store } from "../store";
import type { Attorney, Lead } from "../types";
import { qualify, RULES_VERSION, type Outcome } from "./qualify";

export const MAX_ASSIGNMENTS_PER_HOUR = 60; // a flood goes to the staff queue, not to firms
export interface Profile { accepting: boolean; capacity: number; licenseVerified: boolean }
export interface Routing {
  leadId: string; submittedAt: string; qualifiedAt: string | null; assignedAt: string | null; acknowledgedAt: string | null;
  outcome: Outcome | "error"; reasons: string[]; attorneyId: string; firm: string; queue: string; // queue "" = not waiting for staff
}

const DEFAULT_PROFILE: Profile = { accepting: true, capacity: 20, licenseVerified: false }; // an unverified firm never gets auto-assigned
const SAMPLE_PROFILES: Record<string, Profile> = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`sample-attorney-${n}`, { accepting: true, capacity: n === 3 ? 1 : 20, licenseVerified: true }]));

const g = globalThis as unknown as { __ffcRouting?: { records: Map<string, Routing>; profiles: Map<string, Profile>; last: Map<string, number>; times: number[]; seq: number } };
const state = () => (g.__ffcRouting ??= { records: new Map(), profiles: new Map(Object.entries(SAMPLE_PROFILES)), last: new Map(), times: [], seq: 0 });

/** Auto-assign switch: on only for a local sample-data dev server. Production stays OFF until Carlos and counsel approve. */
export const autoAssignOn = () => !usingDatabase() && process.env.NODE_ENV === "development";
export const profileOf = (id: string) => state().profiles.get(id) ?? DEFAULT_PROFILE;
export const setProfile = (id: string, p: Profile) => { state().profiles.set(id, p); };
export const routingRecords = () => [...state().records.values()];

async function openReferrals(attorneyId: string, leads: Lead[]): Promise<number> {
  let n = 0;
  for (const l of leads) if (l.status === "sent_to_attorney" && (await store.referrals(l.id)).some((r) => r.attorneyId === attorneyId && r.outcome === "pending")) n++;
  return n;
}

/** Eligible firms, least recently assigned first (round-robin). */
export async function candidates(lead: Lead): Promise<Attorney[]> {
  const leads = await store.list({});
  const ok: Attorney[] = [];
  for (const a of matchAttorneys(await store.attorneys(), lead)) { // active + state + language + practice + city
    const p = profileOf(a.id);
    if (p.accepting && p.licenseVerified && (await openReferrals(a.id, leads)) < p.capacity) ok.push(a);
  }
  return ok.sort((x, y) => (state().last.get(x.id) ?? 0) - (state().last.get(y.id) ?? 0) || x.id.localeCompare(y.id));
}

const toQueue = async (r: Routing, why: string) => {
  r.queue = why;
  await store.record({ leadId: r.leadId, actor: "system:router", action: "lead.queued", detail: { why, reasons: r.reasons.join(",") } });
  return r;
};

/** Runs once per lead. Never throws and never drops: anything not assigned ends in the staff queue with a reason. */
export async function processLead(leadId: string): Promise<Routing | null> {
  const s = state();
  const lead = await store.get(leadId);
  if (!lead || s.records.has(leadId)) return s.records.get(leadId) ?? null;
  const r: Routing = { leadId, submittedAt: lead.createdAt, qualifiedAt: null, assignedAt: null, acknowledgedAt: null, outcome: "error", reasons: [], attorneyId: "", firm: "", queue: "" };
  s.records.set(leadId, r); // claimed before any await below, so a second run does nothing
  try {
    const q = qualify(lead);
    r.outcome = q.outcome; r.reasons = q.reasons;
    await store.record({ leadId, actor: "system:rules", action: "lead.rules_checked", detail: { version: RULES_VERSION, outcome: q.outcome, reasons: q.reasons.join(",") } });
    if (q.outcome !== "qualified") return await toQueue(r, q.outcome);
    if (moveError(lead, "qualified", "system") || (await store.setStatus(leadId, "qualified", "system:rules", "new")) === "conflict") return await toQueue(r, "staff_got_there_first");
    r.qualifiedAt = new Date().toISOString();

    s.times = s.times.filter((t) => Date.now() - t < 3600_000);
    if (s.times.length >= MAX_ASSIGNMENTS_PER_HOUR) return await toQueue(r, "assignment_limit");
    for (const a of await candidates((await store.get(leadId))!)) {
      s.last.set(a.id, ++s.seq); // take the turn before awaiting
      const ref = await store.refer(leadId, a.id, "system:router", { fields: null, method: "portal", note: `auto-assigned (${RULES_VERSION})` });
      if (typeof ref === "string") continue; // the same guards as a manual referral; try the next firm
      r.assignedAt = ref.sentAt; r.attorneyId = a.id; r.firm = a.firm; s.times.push(Date.now());
      await store.record({ leadId, actor: "system:router", action: "lead.assigned", detail: { attorneyId: a.id, version: RULES_VERSION } });
      return r;
    }
    return await toQueue(r, "no_eligible_firm");
  } catch {
    r.outcome = "error";
    return await toQueue(r, "error").catch(() => r);
  }
}

/** Median and 90th percentile of submit -> assigned, in seconds. */
export function assignStats(records: Routing[]): { n: number; median: number; p90: number } | null {
  const s = records.filter((r) => r.assignedAt).map((r) => (Date.parse(r.assignedAt!) - Date.parse(r.submittedAt)) / 1000).sort((a, b) => a - b);
  if (!s.length) return null;
  const at = (p: number) => Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] * 10) / 10;
  return { n: s.length, median: at(0.5), p90: at(0.9) };
}
