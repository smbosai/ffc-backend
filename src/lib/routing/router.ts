// Qualify then assign. The records live in ./book (memory with sample data, Postgres with a database). Automatic
// assignment is OFF with a database: assign() below refuses, whoever calls it.
import type { CreditReason } from "../billing/reasons";
import { creditOnWithdraw } from "../billing/ledger";
import { sweepFollowUps } from "../messaging/followups";
import { usingDatabase } from "../mode";
import { db as database, withTxDb } from "../../db";
import { firmRepo, type Db } from "../repo/firm";
import { unansweredOf } from "../repo/pause";
import { moveError } from "../moves";
import { termsOk } from "../billing/terms";
import { isReceiving, pauses, resumeDue, type Pause } from "../receiving";
import { isMinor, isThirdParty } from "../qualifier/keywords";
import { isLiveReferral, store } from "../store";
import type { Attorney, Lead, Referral } from "../types";
import { isLive } from "../types";
import { ackDeadline, referralState, type ReferralState } from "../practice/referral-state";
import { databaseFacts } from "./db-facts";
import { alertAssigned, sweepAlerts } from "../alerts/ladder";
import { book, sampleRecords, type Routing } from "./book";
import { qualify, RULES_VERSION } from "./qualify";
import { BLOCKER_LABEL, type Blocker, type CancelReason } from "./router-labels";
import { beat } from "../ops/state";
import { closedNow, localTime, MAX_HOLD_MS, opensAt, scheduleOf, type Schedule } from "./schedule";
import { scoreOf, type Score } from "./score";

export const MAX_ASSIGNMENTS_PER_HOUR = 60; // a flood goes to the staff queue, not to firms
export const MAX_REASSIGNMENTS = 2;
export interface Profile { capacity: number; licenseVerified: boolean } // pausing is in ../receiving
export type { Routing };
const DEFAULT_PROFILE: Profile = { capacity: 20, licenseVerified: false }; // an unverified firm never gets auto-assigned
const SAMPLE_PROFILES: Record<string, Profile> = Object.fromEntries([1, 2, 3, 4, 5].map((n) => [`sample-attorney-${n}`, { capacity: n === 3 ? 1 : 20, licenseVerified: true }]));

const g = globalThis as unknown as { __ffcProfiles?: Map<string, Profile>; __ffcAutoTest?: boolean };
const profiles = () => (g.__ffcProfiles ??= new Map(Object.entries(SAMPLE_PROFILES)));

/** Auto-assign switch: on only for a local sample-data dev server. Production stays OFF until Carlos and counsel approve. */
export const autoAssignOn = () => g.__ffcAutoTest ?? (!usingDatabase() && process.env.NODE_ENV === "development");
/** Tests only: run the database router as it will behave once approved. There is no setting that does this. */
export function autoAssignInTests(on: boolean | undefined) {
  if (process.env.NODE_ENV === "production") throw new Error("tests_only");
  g.__ffcAutoTest = on;
}
export const profileOf = (id: string) => profiles().get(id) ?? DEFAULT_PROFILE;
export const setProfile = (id: string, p: Profile) => { profiles().set(id, p); };
/** Sample data only (the sample screens and tests). Elsewhere ask book(). */
export const routingRecords = sampleRecords;

export { BLOCKER_LABEL, type Blocker };
export interface Held { r: Referral; leadStatus: Lead["status"]; st: ReferralState }

/** What decides whether a firm can take a lead, apart from its referrals. */
export interface FirmFacts { receiving: boolean; terms: boolean; licensed: boolean; capacity: number; schedule: Schedule }
const sampleFacts = (attorneyId: string, now: number): FirmFacts =>
  ({ receiving: isReceiving(attorneyId), terms: termsOk(attorneyId, now), licensed: profileOf(attorneyId).licenseVerified, capacity: profileOf(attorneyId).capacity, schedule: scheduleOf(attorneyId) });
export const factsOf = async (attorneyId: string, now: number = Date.now()): Promise<FirmFacts> =>
  usingDatabase() ? databaseFacts(attorneyId, now, DEFAULT_PROFILE.capacity) : sampleFacts(attorneyId, now);

/** Every referral, by firm. */
export async function referralsByFirm(): Promise<Map<string, Held[]>> {
  const out = new Map<string, Held[]>();
  for (const h of await store.referralHistory()) {
    const mine = out.get(h.r.attorneyId);
    if (mine) mine.push(h);
    else out.set(h.r.attorneyId, [h]);
  }
  return out;
}

/** Leads this firm was given today and this month on its own clock. One taken back unanswered does not count. */
export function received(attorneyId: string, held: Held[], now: number, tz: string = scheduleOf(attorneyId).tz): { today: number; month: number } {
  const today = localTime(now, tz).date;
  const days = held.filter(({ st }) => !st.revokedAt || st.acknowledgedAt).map(({ r }) => localTime(Date.parse(r.sentAt), tz).date);
  return { today: days.filter((d) => d === today).length, month: days.filter((d) => d.slice(0, 7) === today.slice(0, 7)).length };
}

/**
 * Why a firm whose coverage fits would still not be given a lead. Empty = it can take one. `hoursAt` lets the gap
 * report ask whether the firm was open when the lead came in.
 */
export function blockersOf(attorneyId: string, held: Held[], now: number, hoursAt: number = now, f: FirmFacts = sampleFacts(attorneyId, now)): Blocker[] {
  const out: Blocker[] = [];
  const s = f.schedule, got = received(attorneyId, held, now, s.tz);
  if (!f.receiving) out.push("paused");
  if (!f.terms) out.push("no_terms");
  if (!f.licensed) out.push("license");
  if (held.filter(({ r, leadStatus, st }) => leadStatus === "sent_to_attorney" && (r.outcome === "pending" || r.outcome === "accepted") && !st.revokedAt).length >= f.capacity) out.push("at_capacity");
  if (s.dailyCap && got.today >= s.dailyCap) out.push("daily_cap");
  if (s.monthlyCap && got.month >= s.monthlyCap) out.push("monthly_cap");
  const closed = closedNow(s, hoursAt);
  if (closed) out.push(closed);
  return out;
}

/** What a person sending by hand should be told first. Pause and terms are hard stops in refer(), not warnings. */
export async function manualWarnings(attorneyId: string, now: number = Date.now()): Promise<Blocker[]> {
  const held = await store.referralHistory(attorneyId);
  return blockersOf(attorneyId, held, now, now, await factsOf(attorneyId, now)).filter((b) => ["outside_hours", "vacation", "daily_cap", "monthly_cap", "at_capacity"].includes(b));
}

export const firmScore = (held: Held[], now: number): Score => scoreOf(held, now);
export const lastAssignedAt = async (attorneyId: string) => (await book().turns()).get(attorneyId)?.lastAt ?? null;

/**
 * Eligible firms, best turn first. Smooth weighted round-robin: every turn each firm earns its weight and the one
 * chosen pays the total back, so firms get leads in proportion to their weight, none is starved, and equal weights
 * are plain round-robin.
 */
export async function candidates(lead: Lead, now: number = Date.now()): Promise<Attorney[]> {
  return (await ranked(lead, now)).map((x) => x.a);
}

/** Firms that could be sent the lead at all (the same rule as sending), before hours and caps. */
const sendable = async (lead: Lead) => (await store.firmStanding(lead)).filter((x) => !x.block).map((x) => x.attorney);

async function ranked(lead: Lead, now: number): Promise<{ a: Attorney; weight: number }[]> {
  const byFirm = await referralsByFirm(), turns = await book().turns();
  const out: { a: Attorney; weight: number }[] = [];
  for (const a of await sendable(lead)) {
    const held = byFirm.get(a.id) ?? [];
    if (!blockersOf(a.id, held, now, now, await factsOf(a.id, now)).length) out.push({ a, weight: firmScore(held, now).weight });
  }
  const owed = (x: { a: Attorney; weight: number }) => (turns.get(x.a.id)?.credit ?? 0) + x.weight;
  const last = (x: { a: Attorney }) => turns.get(x.a.id)?.last ?? 0;
  return out.sort((x, y) => owed(y) - owed(x) || last(x) - last(y) || x.a.id.localeCompare(y.a.id));
}

const toQueue = async (r: Routing, why: string, retryAt = "") => {
  r.queue = why;
  r.queuedAt = new Date(Date.now()).toISOString();
  r.retryAt = retryAt || undefined;
  await book().save(r);
  await store.record({ leadId: r.leadId, actor: "system:router", action: "lead.queued", detail: { why, reasons: r.reasons.join(",") } });
  return r;
};

export const WAITING = "waiting_for_open";

/** When the first firm that is only shut for now could take this lead. Null = waiting would not help. */
async function nextOpening(lead: Lead, tried: Set<string>, now: number): Promise<{ at: number; tz: string } | null> {
  const byFirm = await referralsByFirm();
  const times: { at: number; tz: string }[] = [];
  for (const a of await sendable(lead)) {
    if (tried.has(a.id)) continue;
    const f = await factsOf(a.id, now), s = f.schedule;
    if (!closedNow(s, now)) continue;
    const t = opensAt(s, now);
    if (t && !blockersOf(a.id, byFirm.get(a.id) ?? [], t, t, f).length) times.push({ at: t, tz: s.tz }); // e.g. a daily cap has reset by then
  }
  return times.sort((a, b) => a.at - b.at)[0] ?? null;
}

// The person was told a firm will be in touch, so a note, a call or marking them Contacted keeps the hold.
// Only an explicit act ends it: sending it by hand, closing it or another move out of Qualified, or Cancel auto-assign.
export const HELD_STATUSES = ["qualified", "contacted"];
const staffActed = async (r: Routing) => (await store.audit(r.leadId)).some((e) => e.at >= r.queuedAt! && !/^(system:|practice:|intake$|ai$|ai:)/.test(e.actor)
  && (e.action === "referral.created" || (e.action === "lead.status_changed" && !HELD_STATUSES.includes(String(e.detail.to)))));

/** Something just happened to a lead: if it ended a hold, say so now instead of at the next sweep. Never assigns. */
export async function endHoldIfTaken(leadId: string): Promise<void> {
  const r = await book().get(leadId);
  if (r?.queue === WAITING) await retryWaiting(r, 0); // time 0: nothing is due, only the checks run
}

/** Staff stop the automatic assignment of a held lead, with a reason. */
export async function cancelHold(leadId: string, actor: string, why: CancelReason | CreditReason): Promise<boolean> {
  const r = await book().get(leadId);
  if (!r || r.queue !== WAITING || !(await book().take(leadId, WAITING))) return false;
  r.queue = "";
  await store.record({ leadId, actor, action: "lead.auto_assign_cancelled", detail: { why } });
  await toQueue(r, "auto_assign_cancelled");
  return true;
}

/** A lead waiting for firms to open: drop it if staff took it over; assign it once the time has come. */
async function retryWaiting(r: Routing, now: number): Promise<void> {
  const due = now >= Date.parse(r.retryAt!);
  if (due) {
    if (!(await book().take(r.leadId, WAITING))) return; // claimed first, so a second sweep leaves it alone
    r.queue = "";
  }
  const lead = await store.get(r.leadId);
  const live = (await store.referrals(r.leadId)).find((x) => isLive(x.outcome));
  if (live) { Object.assign(r, { queue: "", retryAt: undefined, heldSince: undefined, warmCallAt: undefined, assignedAt: live.sentAt, attorneyId: live.attorneyId, firm: (await store.attorney(live.attorneyId))?.firm ?? "" }); await book().save(r); return; }
  if (!lead || !HELD_STATUSES.includes(lead.status) || (await staffActed(r))) { await toQueue(r, "staff_got_there_first"); return; }
  if (!due) return;
  const q = qualify(lead, new Date(now));
  r.outcome = q.outcome; r.reasons = q.reasons;
  if (q.outcome !== "qualified") { await toQueue(r, q.outcome); return; }
  // A firm can only be sent a Qualified lead, so one we marked Contacted goes back first.
  if (lead.status === "contacted" && (moveError(lead, "qualified", "system") || (await store.setStatus(r.leadId, "qualified", "system:router", "contacted")) === "conflict")) { await toQueue(r, "staff_got_there_first"); return; }
  await assign(r, now);
}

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
  const lead = await store.get(leadId);
  const had = await book().get(leadId);
  if (!lead || lead.erasure || had) return had ?? null;
  const r: Routing = { leadId, submittedAt: lead.createdAt, qualifiedAt: null, assignedAt: null, acknowledgedAt: null, outcome: "error", reasons: [], attorneyId: "", firm: "", queue: "", reassigned: 0 };
  if (!(await book().claim(r))) return (await book().get(leadId)) ?? null; // a second run does nothing
  try {
    // Saved, not routed: staff decide whether the new consent lifts the earlier stop.
    if (lead.newAfterStop) return await toQueue(r, "asked_to_stop_before");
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
  const r = await book().get(leadId);
  if (r && (!r.queue || r.assignedAt)) return r; // assigned, or being processed right now
  if (r?.queue === WAITING) return r; // the retry at opening looks at the answers again
  await book().forget(leadId);
  const out = await processLead(leadId);
  if (out && r) { out.submittedAt = new Date(Date.now()).toISOString(); await book().save(out); }
  return out;
}

/** Give a qualified lead to the next eligible firm that has not had it yet, through the same guards as a manual referral. */
async function assign(r: Routing, now: number = Date.now()): Promise<Routing> {
  if (usingDatabase() && !autoAssignOn()) return toQueue(r, "auto_assign_off"); // the one door to a firm
  if ((await book().assignedSince(Date.now() - 3600_000)) >= MAX_ASSIGNMENTS_PER_HOUR) return toQueue(r, "assignment_limit");
  const had = await store.referrals(r.leadId);
  if (had.some((x) => isLive(x.outcome))) return toQueue(r, "already_referred"); // a firm holds it: staff decide
  const tried = new Set(had.map((x) => x.attorneyId));
  const lead = (await store.get(r.leadId))!;
  // A related lead (likely the same crash) goes to the firm already holding the other one, when that firm fits.
  const theirs = new Set<string>();
  if (lead.relatedTo) for (const m of await store.caseOf(lead.relatedTo)) for (const x of await store.referrals(m.id)) if (isLiveReferral(x)) theirs.add(x.attorneyId);
  const field = (await ranked(lead, now)).filter((x) => !tried.has(x.a.id)).sort((x, y) => Number(theirs.has(y.a.id)) - Number(theirs.has(x.a.id)));
  const total = field.reduce((n, x) => n + x.weight, 0);
  for (const { a } of field) {
    // take the turn before sending
    const turn = new Map(field.map((x) => [x.a.id, x.weight - (x.a.id === a.id ? total : 0)]));
    await book().move(turn, a.id);
    const ref = await store.refer(r.leadId, a.id, "system:router", { fields: null, method: "portal", note: `auto-assigned (${RULES_VERSION})` });
    if (typeof ref === "string") { // no lead went out, so nobody's turn was used
      await book().move(new Map([...turn].map(([id, n]) => [id, -n])));
      continue;
    }
    await book().assigned(a.id, ref.sentAt);
    r.assignedAt ??= ref.sentAt; r.attorneyId = a.id; r.firm = a.firm; r.queue = ""; r.retryAt = r.heldSince = r.warmCallAt = undefined;
    await book().save(r);
    await alertAssigned(ref);
    await store.record({ leadId: r.leadId, actor: "system:router", action: "lead.assigned", detail: { attorneyId: a.id, version: RULES_VERSION } });
    return r;
  }
  const opens = await nextOpening((await store.get(r.leadId))!, tried, now);
  if (!opens || opens.at > Date.parse(r.heldSince ?? new Date(now).toISOString()) + MAX_HOLD_MS) return toQueue(r, "no_eligible_firm");
  r.heldSince ??= new Date(now).toISOString();
  r.retryTz = opens.tz;
  return toQueue(r, WAITING, new Date(opens.at).toISOString());
}

/**
 * Take a referral away from a firm (no answer in time, or declined). The firm loses access at once. An automatic
 * assignment moves on to the next firm; otherwise, or after MAX_REASSIGNMENTS, the lead goes back to staff.
 */
export async function release(referralId: string, leadId: string, why: "expired" | "declined", cause: string = why, pausedBy?: "ffc" | "firm"): Promise<boolean> {
  if (!(await store.revokeReferral(referralId, "system:router", { outcome: why, reason: cause, excused: cause === "firm_paused", pausedBy, unopened: true }))) return false;
  const taken = await store.referral(referralId);
  await store.record({ leadId, actor: "system:router", action: "practice.revoked", detail: { referralId, attorneyId: taken?.attorneyId ?? "", why: cause } });
  const trail = await store.referralTrail(leadId);
  const others = (await store.referrals(leadId)).some((x) => x.id !== referralId && !trail.get(x.id)?.revokedAt);
  if (others) return true; // staff also sent it elsewhere
  const r = await book().get(leadId);
  if (r) {
    r.attorneyId = ""; r.firm = ""; r.acknowledgedAt = null;
    await book().save(r);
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

/**
 * THE way a lead is taken from a firm by our or staff's decision: status move, "has a lawyer" / "stop" (staff or chat),
 * deletion request, license revoked. Each referral taken back meets the credit rules here and nowhere else. Access ends
 * for good, with no automatic reassignment. `move`: a status change that releases the firm happens in the same step
 * ("conflict" if the lead had already moved, and then nothing happens). (An unanswered or declined referral is
 * release() above: it was never acknowledged, so there is nothing to credit.)
 */
export async function withdraw(leadId: string, actor: string, detail: Record<string, string>,
  o: { only?: (ref: Referral) => boolean; unopened?: boolean; move?: { from: Lead["status"]; to: Lead["status"] }; keepRouting?: boolean } = {}): Promise<number | "conflict"> {
  let taken: Referral[] = [];
  if (o.move) {
    const out = await store.moveAndRelease(leadId, o.move, actor, detail); // writes the audit rows in the same step
    if (out === "conflict") return out;
    taken = out;
  } else {
    for (const ref of await store.referrals(leadId)) {
      if ((o.only && !o.only(ref)) || !(await store.revokeReferral(ref.id, actor, { outcome: "withdrawn", reason: detail.reason, unopened: o.unopened }))) continue;
      await store.record({ leadId, actor, action: "practice.revoked", detail: { ...detail, referralId: ref.id, attorneyId: ref.attorneyId } });
      taken.push(ref);
    }
  }
  for (const ref of taken) await creditOnWithdraw(ref, detail.reason ?? "", actor);
  const r = o.keepRouting ? undefined : await book().get(leadId);
  if (r) await book().save(Object.assign(r, { attorneyId: "", firm: "", acknowledgedAt: null, reasons: [], queue: "released_by_staff" }));
  return taken.length;
}

/**
 * The firm may no longer practice in the lead's state: take this one referral back (credited, access ends at once) and,
 * if no other firm holds the lead and auto-assign is on, give it to another licensed firm; otherwise it waits for staff.
 * The reassignment limit is not used up.
 */
export async function reassignUnlicensed(ref: Referral, actor: string): Promise<"rerouted" | "to_staff" | "held_elsewhere" | null> {
  if (!(await withdraw(ref.leadId, actor, { reason: "license_revoked" }, { only: (x) => x.id === ref.id, keepRouting: true }))) return null;
  const trail = await store.referralTrail(ref.leadId);
  if ((await store.referrals(ref.leadId)).some((x) => isLive(x.outcome) && !trail.get(x.id)?.revokedAt)) return "held_elsewhere";
  let r = await book().get(ref.leadId);
  if (!r) { // sent by hand, so the router has no record of it yet
    const at = new Date(Date.now()).toISOString();
    r = { leadId: ref.leadId, submittedAt: at, qualifiedAt: at, assignedAt: null, acknowledgedAt: null, outcome: "qualified", reasons: [], attorneyId: "", firm: "", queue: "", reassigned: 0 };
  }
  Object.assign(r, { attorneyId: "", firm: "", acknowledgedAt: null, reasons: [], queue: "" });
  await book().save(r);
  if (autoAssignOn()) {
    await assign(r);
    if (!r.queue) return "rerouted";
  } else await toQueue(r, "firm_license_revoked");
  const lead = await store.get(ref.leadId);
  if (lead && !moveError(lead, "qualified", "system")) await store.setStatus(ref.leadId, "qualified", "system:router", "sent_to_attorney");
  return "to_staff";
}

/** Switch a firm's lead assignment OFF. Referrals it has not acknowledged go back to routing at once. */
export async function pauseFirm(attorneyId: string, pause: Omit<Pause, "at">, actor: string): Promise<number> {
  if (usingDatabase()) return pauseFirmDb(attorneyId, pause, actor);
  pauses().set(attorneyId, { ...pause, at: new Date(Date.now()).toISOString() }); // first, so nothing new is assigned meanwhile
  await store.record({ leadId: null, actor, action: "firm.paused", detail: { attorneyId, by: pause.by, reason: pause.reason, resumeOn: pause.resumeOn } });
  let released = 0;
  for (const { lead, referral: ref } of await store.heldReferrals(attorneyId))
    if (lead.status === "sent_to_attorney" && ref.outcome === "pending" && !referralState(ref.id).acknowledgedAt)
      if (await release(ref.id, lead.id, "expired", "firm_paused", pause.by)) released++;
  return released;
}

/** The switch first (a send locks the same firm row, so nothing new slips in), then its unanswered leads go back. */
async function pauseFirmDb(attorneyId: string, pause: Omit<Pause, "at">, actor: string): Promise<number> {
  await withTxDb((d) => firmRepo(d as unknown as Db, attorneyId).setPause({ ...pause, at: new Date().toISOString() }, actor));
  const page = (after?: string) => unansweredOf(database() as unknown as Db, attorneyId, after);
  let released = 0;
  for (let rows = await page(); rows.length; rows = await page(rows[rows.length - 1].id))
    for (const r of rows) {
      if (!(await release(r.id, r.leadId, "expired", "firm_paused", pause.by))) continue; // answered meanwhile
      released++;
      if (!(await withAFirm(r.leadId))) await store.addNote(r.leadId, "system", "URGENT: the firm paused before answering and the lead was taken back. Send it to another firm.");
    }
  return released;
}

export async function resumeFirm(attorneyId: string, actor: string, why = "switched_on"): Promise<void> {
  if (usingDatabase()) return void (await withTxDb((d) => firmRepo(d as unknown as Db, attorneyId).resume(actor, why)));
  if (!pauses().delete(attorneyId)) return;
  await store.record({ leadId: null, actor, action: "firm.resumed", detail: { attorneyId, why } });
}

export async function acknowledged(leadId: string, at: string) {
  const r = await book().get(leadId);
  if (r) await book().save({ ...r, acknowledgedAt: at });
}

/** Intake notes the lead here first, so the sweeper can retry it if processing never ran. */
export const expect = (leadId: string) => book().expect(leadId);

/** Leads noted at intake but never processed, then (while auto-assign is on) held leads whose firm has opened. */
export async function retryRouting(now: number, assigning: boolean): Promise<void> {
  for (const id of await book().pending()) { await processLead(id); await book().done(id); }
  if (assigning) for (const r of await book().inQueue(WAITING)) await retryWaiting(r, now);
}

/** True while some firm holds the lead, so a "send it to another firm" note would be wrong. */
export const withAFirm = async (leadId: string) => {
  const trail = await store.referralTrail(leadId);
  return (await store.referrals(leadId)).some((x) => isLive(x.outcome) && !trail.get(x.id)?.revokedAt);
};

/**
 * The once-a-minute job: reminders and staff alerts, retry unprocessed leads, and, only while auto-assign is on,
 * assign held leads and take back unanswered automatic assignments. Safe to run twice.
 */
export async function sweep(now: number = Date.now(), reassign: boolean = autoAssignOn()): Promise<number> {
  await beat("sweep", now);
  for (const [id, pause] of [...pauses()]) if (resumeDue(pause, now)) await resumeFirm(id, "system:router", "resume_date");
  await sweepFollowUps(now);
  await sweepAlerts(now);
  await retryRouting(now, reassign);
  let released = 0;
  for (const { lead, referral: ref } of reassign ? await store.heldReferrals() : []) {
    const st = referralState(ref.id);
    const by = ackDeadline(ref);
    if (lead.status === "sent_to_attorney" && by !== null && !st.acknowledgedAt && !st.revokedAt && now > by && (await release(ref.id, lead.id, "expired"))) released++;
  }
  return released;
}

const timer = globalThis as unknown as { __ffcSweeper?: ReturnType<typeof setInterval> };
/** Sample mode has no cron, so the dev server runs the sweeper itself. */
export function startSweeper() {
  // Also needed with auto-assign off: referrals sent by hand still climb the alert ladder.
  if (!usingDatabase() && process.env.NODE_ENV !== "production") (timer.__ffcSweeper ??= setInterval(() => void sweep().catch(() => {}), 60_000)).unref?.();
}

/** Median and 90th percentile of submit -> assigned, in seconds. */
export function assignStats(records: Routing[]): { n: number; median: number; p90: number } | null {
  const s = records.filter((r) => r.assignedAt).map((r) => (Date.parse(r.assignedAt!) - Date.parse(r.submittedAt)) / 1000).sort((a, b) => a - b);
  if (!s.length) return null;
  const at = (p: number) => Math.round(s[Math.min(s.length - 1, Math.ceil(p * s.length) - 1)] * 10) / 10;
  return { n: s.length, median: at(0.5), p90: at(0.9) };
}
