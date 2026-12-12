import { isTestLead } from "./test-lead";
import { DUPLICATE_DAYS, sameName, sharedContact } from "./duplicates";
import { LIST_PAGE } from "./types";
import { forgetCaller } from "./calls";
import { licenceOk, seedSampleLicences } from "./licences";
import { canComplete, emptyOnly, practiceFor } from "./intake-complete";
import type { Answers } from "./validate";
import { ACTIVITY_ACTIONS } from "./activity";
import { firmAudit } from "./firm-audit";
import { referralState, type ReferralState } from "./practice/referral-state";
import { isReceiving } from "./receiving";
import { pinTerms, termsOk } from "./billing/terms";
// Repository interface + in-memory implementation with FAKE sample data.
// Nothing outside this file knows where leads live.
import { isLive, liveBlock, auditChanges, DEFAULT_SHARED, type AiSuggestion, type Attorney, type AuditEvent, type Lead, type LeadFilters, type LeadStatus, type Note, type Referral, type ReferralOutcome, type ReferralMethod, type ShareableField, type ReferralTrail, type Revoke } from "./types";
import { clickIdCutoff, type ClickIds } from "./click-ids";
import { answersProof, consentProof, dncHash } from "./consent-proof";
import { isNewAfterStop, STOP_ACTIONS, stoppedAt, type StopEvent } from "./dnc";
import { ERASED_NAME, ERASED_TEXT, PERSONAL_FIELDS, type DeletionRequest } from "./types";
import { type AttorneyInput, type IntakeInput, type QualifierPatch } from "./validate";
import { usingDatabase } from "./mode";
import { referBlock } from "./moves";
import { DbStore } from "./store-db";
import { PRACTICE_SLUGS, practiceSlug } from "./practices";
import { snapshotOf, covers, firmBlock, type FirmBlock } from "./referrals";

export interface IntakeMeta { ip: string; userAgent: string; key?: string; actor?: string /* staff id when a person typed it in */ }

export interface LeadStore {
  list(f: LeadFilters): Promise<Lead[]>;
  /** The staff list, newest first, a page at a time: `after` is the last lead already shown. `total` counts them all. */
  page(f: LeadFilters, after?: string, size?: number): Promise<{ leads: Lead[]; total: number; next: string | null }>;
  /** Every lead since a time, never capped: for work that must not miss one. TEST leads left out. */
  everyLead(since: string): Promise<Lead[]>;
  get(id: string): Promise<Lead | null>;
  create(input: IntakeInput, channel: Lead["source"]["channel"], meta: IntakeMeta): Promise<Lead & { duplicate?: boolean }>;
  /** With `expected`, writes only if the status is still that (else "conflict"). */
  setStatus(id: string, status: LeadStatus, actor: string, expected?: LeadStatus): Promise<Lead | "conflict" | null>;
  /**
   * A status move that takes the lead from its firm(s), as one step. Returns the referrals taken back. ONLY withdraw()
   * (routing/router) calls this, so that every take-back meets the credit rules.
   */
  moveAndRelease(id: string, move: { from: LeadStatus; to: LeadStatus }, actor: string, detail: Record<string, string>): Promise<Referral[] | "conflict">;
  /** What each referral of the lead has been through. */
  referralTrail(leadId: string): Promise<Map<string, ReferralTrail>>;
  // The two below are for jobs that must see EVERYTHING. Never build such a job on list(): it is a screen's list and a
  // database caps it, so leads would be skipped without a word.
  /** Every referral ever made (or one firm's), with its lead's status now and what the firm did with it (the router's counts). */
  referralHistory(attorneyId?: string): Promise<{ r: Referral; leadStatus: Lead["status"]; st: ReferralState }[]>;
  /** Every referral a firm still holds (not taken back, not declined or expired), with its lead. Staff use only. */
  heldReferrals(attorneyId?: string): Promise<{ lead: Lead; referral: Referral; all: Referral[] }[]>;
  /** Takes a referral back for good. False if it already was (or, with `unopened`, was opened). */
  revokeReferral(referralId: string, actor: string, o: Revoke): Promise<boolean>;
  notes(leadId: string): Promise<Note[]>;
  addNote(leadId: string, author: string, body: string): Promise<Note | null>;
  audit(leadId: string): Promise<AuditEvent[]>;
  record(e: Omit<AuditEvent, "id" | "at">): Promise<void>;
  /** The business events about one lead or one firm, newest first. */
  activity(of: { leadId: string } | { attorneyId: string }, limit: number): Promise<AuditEvent[]>;
  /** Has this phone number told us to stop? The one DNC check: referral and the screens both use it. */
  isDoNotContact(phone: string): Promise<boolean>;
  /** Put a number (its keyed hash) on the stop list with no lead. false = it already stood as "stop": nothing is written. */
  addStop(hash: string, actor: string, reason: string): Promise<boolean>;
  /** The leads that hold this number (its 10 digits), for the screens that follow a stop. */
  leadsWithNumber(ten: string): Promise<Lead[]>;
  /** Only for a lead with newAfterStop: lifts the number's stop and lets this request lead its case. */
  clearStop(leadId: string, actor: string, verification: string): Promise<boolean>;
  /** Every lead of the same case (the lead itself included), oldest first. */
  caseOf(leadId: string): Promise<Lead[]>;
  /** Same phone or email, not yet in this case: what staff may merge. */
  duplicateCandidates(leadId: string): Promise<Lead[]>;
  /** The smoke-test lead saved under that submission id, if it is one. Never a real lead. */
  testLead(key: string): Promise<Lead | null>;
  mergeLeads(leadId: string, otherId: string, actor: string, reason: string, nameDiffers?: boolean): Promise<MergeResult>;
  unmergeLead(leadId: string, actor: string, reason: string): Promise<boolean>;
  /** Leads that share contact details under another name (either direction). */
  relatedLeads(leadId: string): Promise<Lead[]>;
  /** Fill the first lead's empty answers from a second request. Returns the fields filled. */
  fillFromDuplicate(leadId: string, fromId: string): Promise<string[]>;
  updateQualifier(id: string, patch: QualifierPatch, actor: string): Promise<Lead | null>;
  attorneys(): Promise<Attorney[]>;
  attorney(id: string): Promise<Attorney | null>;
  createAttorney(input: AttorneyInput, actor: string): Promise<Attorney>;
  updateAttorney(id: string, patch: Partial<AttorneyInput>, actor: string): Promise<Attorney | null>;
  /** Active attorneys whose states/cities/types/languages cover this lead. */
  /** Every firm whose coverage fits, with what would stop sending to it (null = it can be sent). */
  firmStanding(lead: Lead): Promise<{ attorney: Attorney; block: FirmBlock | null }[]>;
  /** The firms this lead can be sent to now. */
  matches(lead: Lead): Promise<Attorney[]>;
  /** Snapshots the chosen fields, records the referral, moves the lead to sent_to_attorney. */
  refer(leadId: string, attorneyId: string, actor: string, o: { fields: ShareableField[] | null; method: ReferralMethod; note: string; alsoReason?: string }): Promise<Referral | "referrals_off" | "no_lead" | "no_attorney" | "test_lead" | "no_consent" | "represented" | "inactive" | "paused" | "no_terms" | "not_a_match" | "needs_review" | "not_qualified" | "do_not_contact" | "possible_spam" | "already_referred" | "other_firm" | "duplicate" | "no_license" | "erased">;
  referrals(leadId: string): Promise<Referral[]>;
  setReferralOutcome(id: string, outcome: ReferralOutcome, actor: string, note?: string): Promise<Referral | null>;
  referral(id: string): Promise<Referral | null>;
  /** Website step 2: fill answers that are still empty on the lead saved under this intake key. Never overwrites. */
  completeIntake(key: string, answers: Answers, formId?: string): Promise<Lead | "not_found" | "closed">;
  /** For a server job only (offline conversions). Empty once expired. */
  clickIds(leadId: string): Promise<ClickIds>;
  purgeClickIds(now?: number): Promise<number>;
  /** For a deletion request: removes the personal values and click ids from the consent record. The seals stay. */
  eraseConsentPii(leadId: string, actor: string): Promise<boolean>;
  /** Blanks one lead's personal details everywhere this store holds them (see ./deletion). */
  eraseLead(leadId: string, actor: string, request: DeletionRequest, tasks?: string[]): Promise<boolean>;
  /** Staff say a flagged lead is real. Null if there is no such flagged lead. */
  clearSpam(id: string, actor: string, reason: string): Promise<Lead | null>;
  /** AI proposals. The AI never edits the lead: staff accept (optionally with edits) or reject. */
  addSuggestion(leadId: string, s: { source: string; fields: QualifierPatch; unmapped: Record<string, string>; transcript: AiSuggestion["transcript"] }): Promise<AiSuggestion | null>;
  suggestions(leadId: string): Promise<AiSuggestion[]>;
  reviewSuggestion(id: string, decision: "accept" | "reject", actor: string, edits?: QualifierPatch): Promise<(AiSuggestion & { kept?: string[] }) | "not_found" | "already_reviewed">;
  /** Fixed-window rate limit. Returns false when `key` has used up `limit` hits in the current window. */
  allow(key: string, limit: number, windowSec: number): Promise<boolean>;
}

const uid = () => crypto.randomUUID();
const now = () => new Date().toISOString();
// US numbers: "+1 864..." and "(864)..." are the same line.
const dncNumber = (phone: string) => phone.replace(/\D/g, "").slice(-10);
export { DUPLICATE_DAYS };
export const isLiveReferral = (r: Referral) => !referralState(r.id).revokedAt && isLive(r.outcome);
// Taken from a second request only where the first one has nothing. Picked answers only: no free text and no contact
// details, which could reach a firm unread.
const FILLABLE = ["injured", "treatment", "represented", "fault", "accidentDate", "accidentWhen", "state", "accidentType", "bestTime", "policeReport", "otherPartyType"] as const;
export type MergeResult = "ok" | "nothing" | "both_referred" | "not_same_person";
const ago = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

function sample(i: number, p: Partial<Lead> & { name: string }): Lead {
  const created = ago(i * 7 + 1);
  const lead: Lead = {
    id: `sample-${i}`, createdAt: created, updatedAt: created, status: "new",
    phone: "(555) 010-01" + String(10 + i), email: "", bestTime: "", language: "en",
    accidentType: "Car Accidents", state: "FL", city: "Miami", accidentDate: "", where: "", description: "",
    injured: "yes", treatment: "yes", fault: "no", represented: "no", policeReport: "", accidentWhen: "", otherPartyType: "", otherPartyCompany: "", spamSuspect: "", qualifiedAt: null, qualifiedBy: "",
    consent: { given: true, version: "2026-12-v1", text: "FAKE SAMPLE consent text.", ip: "", userAgent: "", at: created, sourceUrl: "https://faultfreeclaims.com/get-started" },
    source: { url: "https://faultfreeclaims.com/get-started", state: "FL", city: "miami", practice: "car-accidents", lang: "en", utm: {}, channel: "website" },
    ...p,
  };
  lead.source = { ...lead.source, state: lead.state, practice: practiceSlug("", lead.accidentType) };
  return lead;
}

// FAKE people and 555 numbers only.
const seed: Lead[] = [
  sample(0, { name: "Test Person One", description: "Rear-ended at a red light, neck pain.", accidentDate: "2026-12-05" }),
  sample(1, { name: "Prueba Dos", language: "es", state: "MS", city: "Jackson", accidentType: "Truck Accidents", fault: "unsure", description: "Choque con camión en la autopista.", source: { url: "https://faultfreeclaims.com/es/get-started", state: "MS", city: "jackson", practice: "truck-accidents", lang: "es", utm: { utm_source: "google" }, channel: "website" } }),
  sample(2, { name: "Test Person Three", status: "contacted", state: "GA", city: "Atlanta", accidentType: "Motorcycle Accidents", treatment: "notyet" }),
  sample(3, { name: "Test Person Four", status: "qualified", state: "FL", city: "Tampa", accidentType: "Slip & Fall", fault: "partly" }),
  sample(4, { name: "Test Person Five", status: "sent_to_attorney", state: "NC", city: "Charlotte", represented: "no" }),
  sample(5, { name: "Test Person Six", status: "closed_lost", state: "FL", city: "Orlando", represented: "yes" }),
];

// Invented firms for the local demo: "(Sample)" in every name, 555-01xx phones, example.com addresses, no bar numbers.
const firm = (n: number, name: string, contactName: string, states: string[], accidentTypes: string[], active = true): Attorney => ({
  id: `sample-attorney-${n}`, createdAt: ago(n * 24), firm: `${name} (Sample)`, contactName, phone: `(555) 010-017${n}`, email: `intake${n}@example.com`,
  states, cities: [], accidentTypes, languages: n % 2 ? ["en", "es"] : ["en"], active, notes: "FAKE sample record. Not a real attorney or firm.",
});
export const SAMPLE_ATTORNEYS: Attorney[] = [
  firm(1, "Testerly Injury Group", "Alex Placeholder", ["FL"], ["car-accidents", "truck-accidents", "slip-and-fall"]),
  firm(2, "Demo & Mockwell", "Jordan Sampleton", ["GA"], ["car-accidents", "slip-and-fall", "motorcycle-accidents"]),
  firm(3, "Fictional Riders Law", "Casey Notreal", ["NC"], ["motorcycle-accidents", "car-accidents"]),
  firm(4, "Parish Placeholder Counsel", "Robin Exampleaux", ["LA"], ["car-accidents"], false), // paused, to see that guard
  firm(5, "Mockingdale Workplace Law", "Sam Dummyfield", ["TN"], ["workplace-injuries"]),
];
seedSampleLicences(SAMPLE_ATTORNEYS);

class MemoryStore implements LeadStore {
  private leads = new Map<string, Lead>(seed.map((l) => [l.id, l]));
  private keys = new Map<string, string>(); // Idempotency-Key -> lead id
  private _clicks = new Map<string, { ids: ClickIds; at: number }>();
  async clickIds(leadId: string) {
    const c = this._clicks.get(leadId);
    return c && c.at >= clickIdCutoff().getTime() ? c.ids : {};
  }
  async eraseConsentPii(leadId: string, actor: string) {
    const l = this.leads.get(leadId);
    if (!l) return false;
    await forgetCaller(l.phone); // before anything wipes the number
    l.consentProofs = (l.consentProofs ?? []).map(({ record, hash }) => ({ record, hash }));
    this._clicks.delete(leadId);
    await this.record({ leadId, actor, action: "consent.pii_erased", detail: {} });
    return true;
  }
  async purgeClickIds(now: number = Date.now()) {
    const old = [...this._clicks].filter(([, c]) => c.at < clickIdCutoff(now).getTime());
    for (const [id] of old) this._clicks.delete(id);
    return old.length;
  }
  private _notes: Note[] = [];
  private _audit: AuditEvent[] = [];

  async list(f: LeadFilters) {
    return Promise.all([...this.leads.values()]
      .filter((l) => (f.includeTest || !isTestLead(l)) && (!f.status || l.status === f.status) && (!f.state || l.state === f.state) &&
        (!f.practice || l.source.practice === f.practice) && (!f.language || l.language === f.language))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .map((l) => this.mark(l)));
  }
  async page(f: LeadFilters, after?: string, size = LIST_PAGE) {
    const all = await this.list(f);
    const from = after ? all.findIndex((l) => l.id === after) + 1 : 0;
    const leads = all.slice(from, from + size);
    return { leads, total: all.length, next: from + size < all.length ? leads[leads.length - 1].id : null };
  }
  async everyLead(since: string) { return (await this.list({})).filter((l) => l.createdAt >= since); }
  async get(id: string) { const l = this.leads.get(id); return l ? this.mark(l) : null; }
  async testLead(key: string) {
    const l = this.leads.get(this.keys.get(key) ?? "");
    return l && isTestLead(l) ? l : null;
  }
  async completeIntake(key: string, answers: Answers, formId = "get-started-step2") {
    const l = this.leads.get(this.keys.get(key) ?? "");
    if (!l) return "not_found" as const;
    if (!canComplete(l, (await this.referrals(l.id)).length)) return "closed" as const;
    const patch = emptyOnly(l, answers);
    const practice = practiceFor(l, answers);
    Object.assign(l, patch, { updatedAt: now() });
    if (practice) l.source.practice = practice;
    const proof = answersProof(l, answers, formId, now());
    if (proof) {
      l.consentProofs = [...(l.consentProofs ?? []), proof];
      await this.record({ leadId: l.id, actor: "system", action: "consent.recorded", detail: { hash: proof.hash } });
    }
    await this.record({ leadId: l.id, actor: "intake", action: "lead.updated", detail: { fields: [...Object.keys(patch), ...(practice ? ["practice"] : [])].join(",") } });
    return l;
  }
  async clearSpam(id: string, actor: string, reason: string) {
    const l = this.leads.get(id);
    if (!l?.spamSuspect) return null;
    const was = l.spamSuspect;
    l.spamSuspect = ""; l.updatedAt = now();
    await this.record({ leadId: id, actor, action: "lead.spam_cleared", detail: { was, reason } });
    return l;
  }
  async create(input: IntakeInput, channel: Lead["source"]["channel"], meta: IntakeMeta) {
    const dupId = meta.key ? this.keys.get(meta.key) : undefined;
    if (dupId) return { ...(this.leads.get(dupId) as Lead), duplicate: true };
    const t = now();
    const place = input.source.state || "";
    const id = uid();
    const proof = consentProof(id, input, channel, meta, t);
    const lead: Lead = {
      consentProofs: [proof],
      id, createdAt: t, updatedAt: t, status: "new",
      name: input.name, phone: input.phone, email: input.email, bestTime: input.bestTime, language: input.source.lang,
      accidentType: input.accidentType, state: place, city: input.source.city, accidentDate: input.date, where: input.where,
      description: input.description, injured: input.injured, treatment: input.treatment, fault: input.fault, represented: input.represented,
      policeReport: input.policeReport, accidentWhen: input.accidentWhen ?? "", otherPartyType: input.otherPartyType ?? "", otherPartyCompany: input.otherPartyCompany ?? "", spamSuspect: input.spamSuspect ?? "", qualifiedAt: null, qualifiedBy: "",
      consent: { given: true, version: input.consentVersion, text: input.consentText, ip: "", userAgent: meta.userAgent, at: t, sourceUrl: input.source.url },
      source: { url: input.source.url, state: input.source.state, city: input.source.city, practice: input.source.practice, lang: input.source.lang, utm: input.source.utm, channel },
    };
    this.leads.set(lead.id, lead);
    if (channel === "website" && input.clickIds && Object.keys(input.clickIds).length) this._clicks.set(id, { ids: input.clickIds, at: Date.parse(t) });
    if (meta.key) this.keys.set(meta.key, lead.id);
    await this.record({ leadId: lead.id, actor: meta.actor ?? "intake", action: "lead.created", detail: { channel } });
    await this.record({ leadId: lead.id, actor: "system", action: "consent.recorded", detail: { hash: proof.hash } });
    if (!isTestLead(lead)) await this.linkDuplicate(lead);
    return lead;
  }
  async setStatus(id: string, status: LeadStatus, actor: string, expected?: LeadStatus) {
    const l = this.leads.get(id);
    if (!l) return null;
    if (expected && l.status !== expected) return "conflict" as const;
    const from = l.status;
    l.status = status; l.updatedAt = now();
    await this.record({ leadId: id, actor, action: "lead.status_changed", detail: { from, to: status } });
    return l;
  }
  async notes(leadId: string) { return this._notes.filter((n) => n.leadId === leadId); }
  async addNote(leadId: string, author: string, body: string) {
    if (!this.leads.has(leadId)) return null;
    const n: Note = { id: uid(), leadId, author, body, createdAt: now() };
    this._notes.push(n);
    await this.record({ leadId, actor: author, action: "note.added", detail: {} });
    return n;
  }
  async audit(leadId: string) { return this._audit.filter((e) => e.leadId === leadId); }
  async activity(of: { leadId: string } | { attorneyId: string }, limit: number) {
    const about = (e: AuditEvent) => ("leadId" in of ? e.leadId === of.leadId : e.detail.attorneyId === of.attorneyId);
    return this._audit.filter((e) => (ACTIVITY_ACTIONS as readonly string[]).includes(e.action) && about(e)).slice(-limit).reverse();
  }
  async record(e: Omit<AuditEvent, "id" | "at">) { this._audit.push({ ...e, id: uid(), at: now() }); }
  // By number, not by lead: a duplicate or later lead from the same phone is covered too.
  private stops(): StopEvent[] {
    return this._audit.filter((e) => (STOP_ACTIONS as readonly string[]).includes(e.action))
      .map((e) => ({ action: e.action, at: e.at, leadId: e.leadId ?? "", number: dncNumber(this.leads.get(e.leadId ?? "")?.phone ?? ""), hash: e.detail.phone ?? "" }));
  }
  async isDoNotContact(phone: string) {
    return stoppedAt(this.stops(), dncNumber(phone), dncHash(phone)) !== null;
  }
  async addStop(hash: string, actor: string, reason: string) {
    if (stoppedAt(this.stops(), "", hash) !== null) return false;
    await this.record({ leadId: null, actor, action: "dnc.hashed", detail: { phone: hash, channel: "staff_number", ...(reason ? { reason } : {}) } });
    return true;
  }
  async leadsWithNumber(ten: string) {
    return Promise.all([...this.leads.values()].filter((l) => dncNumber(l.phone) === ten).map((l) => this.mark(l)));
  }
  async clearStop(leadId: string, actor: string, verification: string) {
    const l = this.leads.get(leadId);
    if (!l || !(await this.mark(l)).newAfterStop) return false;
    await this.record({ leadId, actor, action: "dnc.cleared", detail: { verification, phone: dncHash(l.phone) } });
    // The new request leads its case, unless a firm already holds the person.
    const all = this.members(l);
    if (all.length > 1 && !all.some((m) => this._referrals.some((r) => r.leadId === m.id && isLiveReferral(r))))
      for (const x of all) x.duplicateOf = x === l ? undefined : l.id;
    return true;
  }
  private members(l: Lead): Lead[] {
    const root = l.duplicateOf ?? l.id;
    return [...this.leads.values()].filter((x) => x.id === root || x.duplicateOf === root).sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  // The first lead of a case: the oldest clean one. A possible-spam submission never leads, so junk sent with someone's
  // number cannot hold their real request.
  private async setHead(all: Lead[]) {
    const rank = await Promise.all(all.map(async (x) => ({ x, bad: x.spamSuspect ? 2 : (await this.isDoNotContact(x.phone)) ? 1 : 0 })));
    const head = rank.sort((a, b) => a.bad - b.bad || a.x.createdAt.localeCompare(b.x.createdAt))[0].x;
    for (const x of all) x.duplicateOf = x === head ? undefined : head.id;
    return head;
  }
  // Intake from any channel: the same phone or email within 30 days. Same name = one case (staff can undo it); another
  // name = a related lead with its own case.
  private async linkDuplicate(lead: Lead) {
    const since = Date.now() - DUPLICATE_DAYS * 86_400_000;
    const matches = [...this.leads.values()].reverse().filter((x) => x.id !== lead.id && !isTestLead(x) && Date.parse(x.createdAt) >= since && sharedContact(x, lead));
    const match = matches.find((x) => sameName(x.name, lead.name));
    if (!match) {
      const other = matches.find((x) => !x.spamSuspect);
      if (!other) return;
      lead.relatedTo = other.duplicateOf ?? other.id;
      await this.record({ leadId: lead.id, actor: "system", action: "lead.related_linked", detail: { with: lead.relatedTo, matched: sharedContact(other, lead) } });
      return;
    }
    const all = [...this.members(match), lead];
    if (all.every((x) => x.spamSuspect)) return; // junk and junk: no case
    const head = await this.setHead(all);
    await this.record({ leadId: lead.id, actor: "system", action: "lead.duplicate_linked", detail: { primary: head.id, matched: sharedContact(match, lead) } });
    const held = this._referrals.find((r) => isLiveReferral(r) && referralState(r.id).acknowledgedAt && all.some((x) => x.id === r.leadId));
    if (held) await this.addNote(held.leadId, "system", "The same person sent another request (see Same person on this lead). It stays with this referral: not sent or billed again.");
  }
  async caseOf(leadId: string) { const l = this.leads.get(leadId); return l ? Promise.all(this.members(l).map((x) => this.mark(x))) : []; }
  async duplicateCandidates(leadId: string) {
    const l = this.leads.get(leadId);
    if (!l) return [];
    const mine = new Set(this.members(l).map((x) => x.id));
    return [...this.leads.values()].filter((x) => !mine.has(x.id) && !isTestLead(x) && !isTestLead(l) && sharedContact(x, l) && sameName(x.name, l.name));
  }
  async relatedLeads(leadId: string) {
    const l = this.leads.get(leadId);
    if (!l) return [];
    const mine = new Set(this.members(l).map((x) => x.id));
    return [...this.leads.values()].filter((x) => !mine.has(x.id) && ((!!x.relatedTo && mine.has(x.relatedTo)) || this.members(x).some((m) => m.id === l.relatedTo)));
  }
  async mergeLeads(leadId: string, otherId: string, actor: string, reason: string, nameDiffers = false): Promise<MergeResult> {
    const a = this.leads.get(leadId), b = this.leads.get(otherId);
    if (!a || !b || this.members(a).includes(b)) return "nothing";
    if (!sharedContact(a, b) || (!nameDiffers && !sameName(a.name, b.name))) return "not_same_person";
    const held = (l: Lead) => this.members(l).some((m) => this._referrals.some((r) => r.leadId === m.id && isLiveReferral(r)));
    if (held(a) && held(b)) return "both_referred";
    const all = [...this.members(a), ...this.members(b)];
    for (const x of all) x.relatedTo = undefined;
    const head = await this.setHead(all);
    await this.record({ leadId, actor, action: "lead.merged", detail: { with: otherId, primary: head.id, reason, ...(nameDiffers ? { nameDiffers: "yes" } : {}) } });
    return "ok";
  }
  async unmergeLead(leadId: string, actor: string, reason: string) {
    const l = this.leads.get(leadId);
    const rest = l ? this.members(l).filter((x) => x !== l) : [];
    if (!l || !rest.length) return false;
    const was = l.duplicateOf ?? l.id;
    l.duplicateOf = undefined;
    const head = await this.setHead(rest);
    await this.record({ leadId, actor, action: "lead.unmerged", detail: { from: was === leadId ? head.id : was, reason } });
    return true;
  }
  async fillFromDuplicate(leadId: string, fromId: string) {
    const to = this.leads.get(leadId), from = this.leads.get(fromId);
    if (!to || !from || to.erasure) return [];
    // The accident type is only taken when it is one of ours (the field itself accepts any text).
    const patch = Object.fromEntries(FILLABLE.filter((k) => !to[k] && from[k] && (k !== "accidentType" || PRACTICE_SLUGS.includes(practiceSlug("", from[k])))).map((k) => [k, from[k]]));
    const fields = Object.keys(patch);
    if (!fields.length) return [];
    const mark = { ref: `D-${fromId.slice(0, 8).toUpperCase()}`, at: now() };
    Object.assign(to, patch, { updatedAt: mark.at, filledFrom: { ...to.filledFrom, ...Object.fromEntries(fields.map((k) => [k, mark])) } });
    if (patch.accidentType) to.source.practice = practiceSlug("", String(patch.accidentType));
    await this.record({ leadId, actor: "system", action: "lead.updated", detail: { fields: fields.join(","), from: fromId, ref: mark.ref } });
    return fields;
  }
  async eraseLead(leadId: string, actor: string, request: DeletionRequest, tasks: string[] = []) {
    const l = this.leads.get(leadId);
    if (!l) return false;
    // First, while the number is still here.
    await forgetCaller(l.phone);
    if (request.neverContact || (await this.isDoNotContact(l.phone))) {
      const hash = dncHash(l.phone);
      if (hash) await this.record({ leadId, actor, action: "dnc.hashed", detail: { phone: hash } });
    }
    for (const k of PERSONAL_FIELDS) l[k] = k === "name" ? ERASED_NAME : "";
    l.consent.userAgent = ""; l.consent.ip = "";
    delete l.source.utm.utm_term; delete l.source.utm.utm_content;
    l.source.url = l.source.url.split(/[?#]/)[0]; l.consent.sourceUrl = l.consent.sourceUrl.split(/[?#]/)[0];
    for (const n of this._notes) if (n.leadId === leadId) n.body = ERASED_TEXT;
    for (const s of this._suggestions) if (s.leadId === leadId) Object.assign(s, { fields: {}, unmapped: {}, transcript: [], status: s.status === "pending" ? "rejected" : s.status });
    for (const r of this._referrals) if (r.leadId === leadId) { for (const k of PERSONAL_FIELDS) if (r.snapshot[k]) r.snapshot[k] = ERASED_TEXT; r.note = ""; }
    await this.eraseConsentPii(leadId, actor);
    for (const body of tasks) await this.addNote(leadId, actor, body);
    const { note: _note, ...codes } = request; // eslint-disable-line @typescript-eslint/no-unused-vars
    l.erasure = { ...codes, at: now(), by: actor }; // last: only a completed erase counts
    l.updatedAt = l.erasure.at;
    await this.record({ leadId, actor, action: "lead.erased", detail: { requestedBy: request.requestedBy, channel: request.channel, verification: request.verification } });
    return true;
  }
  private async mark(l: Lead) {
    const events = this.stops(), stop = stoppedAt(events, dncNumber(l.phone), dncHash(l.phone));
    l.doNotContact = Boolean(l.erasure) || stop !== null;
    l.newAfterStop = stop !== null && isNewAfterStop(l, stop, events) ? stop : undefined;
    l.chatEngaged = this._audit.some((e) => e.action === "chat.engaged" && e.leadId === l.id);
    return l;
  }
  // Only the dev server gets the demo firms; tests start with none.
  private _attorneys = new Map<string, Attorney>(process.env.NODE_ENV === "development" ? SAMPLE_ATTORNEYS.map((a) => [a.id, { ...a }]) : []);
  private _referrals: Referral[] = [];
  async updateQualifier(id: string, patch: QualifierPatch, actor: string) {
    const l = this.leads.get(id); if (!l || l.erasure) return null;
    const changes = auditChanges(l, patch);
    for (const k of Object.keys(patch)) delete l.filledFrom?.[k]; // overwritten by staff: no longer from the duplicate
    Object.assign(l, patch); if (patch.accidentType !== undefined) l.source.practice = practiceSlug("", patch.accidentType); l.updatedAt = now(); l.qualifiedAt = now(); l.qualifiedBy = actor === "ai" ? "ai" : "staff";
    await this.record({ leadId: id, actor, action: "lead.updated", detail: { fields: Object.keys(patch).join(","), changes } });
    return l;
  }
  async attorneys() { return [...this._attorneys.values()]; }
  async attorney(id: string) { return this._attorneys.get(id) ?? null; }
  async createAttorney(i: AttorneyInput, actor: string) {
    const a: Attorney = { id: uid(), createdAt: now(), ...i };
    this._attorneys.set(a.id, a);
    await this.record({ leadId: null, actor, action: "attorney.created", detail: { attorneyId: a.id } });
    return a;
  }
  async updateAttorney(id: string, patch: Partial<AttorneyInput>, actor: string) {
    const a = this._attorneys.get(id); if (!a) return null;
    const detail = firmAudit(a, patch);
    Object.assign(a, patch);
    await this.record({ leadId: null, actor, action: "attorney.updated", detail });
    return a;
  }
  private can(a: Attorney, l: Lead) { return { paused: !isReceiving(a.id), terms: termsOk(a.id), licensed: licenceOk(a.id, l.state) }; }
  async firmStanding(l: Lead) { return [...this._attorneys.values()].filter((a) => covers(a, l)).map((a) => ({ attorney: a, block: firmBlock(a, l, this.can(a, l)) })); }
  async matches(l: Lead) { return (await this.isDoNotContact(l.phone)) ? [] : (await this.firmStanding(l)).filter((x) => !x.block).map((x) => x.attorney); }
  async refer(leadId: string, attorneyId: string, actor: string, o: { fields: ShareableField[] | null; method: ReferralMethod; note: string; alsoReason?: string }) {
    const l = this.leads.get(leadId); if (!l) return "no_lead" as const;
    const a = this._attorneys.get(attorneyId); if (!a) return "no_attorney" as const;
    if (isTestLead(l)) return "test_lead" as const;
    if (!l.consent.given) return "no_consent" as const;
    if (l.erasure) return "erased" as const;
    if (await this.isDoNotContact(l.phone)) return "do_not_contact" as const;
    if (this._suggestions.some((x) => x.leadId === leadId && x.status === "pending")) return "needs_review" as const; // AI answers not yet reviewed by staff
    // One case, one referral: while any other lead of the same person is with a firm, this one goes to nobody.
    const others = new Set(this.members(l).filter((x) => x !== l).map((x) => x.id));
    if (this._referrals.some((r) => others.has(r.leadId) && isLiveReferral(r))) return "duplicate" as const;
    const block = referBlock(l); if (block) return block; // has a lawyer, or not qualified yet
    const blocked = firmBlock(a, l, this.can(a, l)); if (blocked) return blocked;
    const live = liveBlock(this._referrals.filter((x) => x.leadId === leadId), a.id, o.alsoReason); if (live) return live; // no await from here to the push
    const fields = o.fields ?? DEFAULT_SHARED;
    const r: Referral = { id: uid(), leadId, attorneyId, firm: a.firm, sentAt: now(), sentBy: actor, method: o.method, sharedFields: fields, snapshot: snapshotOf(l, fields), outcome: "pending", outcomeAt: null, note: o.note };
    this._referrals.push(r);
    pinTerms(r.id, a.id);
    l.status = "sent_to_attorney"; l.updatedAt = r.sentAt;
    await this.record({ leadId, actor, action: "referral.created", detail: { attorneyId, method: o.method, fields: fields.join(","), ...(o.alsoReason ? { alsoReason: o.alsoReason } : {}) } });
    return r;
  }
  async referrals(leadId: string) { return this._referrals.filter((r) => r.leadId === leadId); }
  async referral(id: string) { return this._referrals.find((r) => r.id === id) ?? null; }
  async setReferralOutcome(id: string, outcome: ReferralOutcome, actor: string, note?: string) {
    const r = this._referrals.find((x) => x.id === id); if (!r) return null;
    r.outcome = outcome; r.outcomeAt = now(); if (note) r.note = note;
    await this.record({ leadId: r.leadId, actor, action: "referral.outcome", detail: { referralId: id, outcome } });
    return r;
  }
  async referralHistory(attorneyId?: string) {
    return this._referrals.flatMap((r) => { const l = this.leads.get(r.leadId); return l && (!attorneyId || r.attorneyId === attorneyId) ? [{ r, leadStatus: l.status, st: referralState(r.id) }] : []; });
  }
  async heldReferrals(attorneyId?: string) {
    return this._referrals.filter((r) => isLiveReferral(r) && (!attorneyId || r.attorneyId === attorneyId))
      .flatMap((r) => { const lead = this.leads.get(r.leadId); return lead ? [{ lead, referral: r, all: this._referrals.filter((x) => x.leadId === r.leadId) }] : []; });
  }
  async moveAndRelease(id: string, move: { from: LeadStatus; to: LeadStatus }, actor: string, detail: Record<string, string>) {
    const out = await this.setStatus(id, move.to, actor, move.from);
    if (!out || out === "conflict") return "conflict" as const;
    const taken: Referral[] = [];
    for (const r of await this.referrals(id)) {
      if (!(await this.revokeReferral(r.id, actor, { outcome: "withdrawn", reason: detail.reason }))) continue;
      await this.record({ leadId: id, actor, action: "practice.revoked", detail: { ...detail, referralId: r.id, attorneyId: r.attorneyId } });
      taken.push(r);
    }
    return taken;
  }
  async referralTrail(leadId: string) {
    return new Map(this._referrals.filter((r) => r.leadId === leadId).map((r) => { const t = referralState(r.id); return [r.id, { acknowledgedAt: t.acknowledgedAt, revokedAt: t.revokedAt, confirmedBy: t.confirmedBy ?? "" }]; }));
  }
  async revokeReferral(referralId: string, actor: string, o: Revoke) {
    const r = this._referrals.find((x) => x.id === referralId);
    const t = referralState(referralId);
    if (!r || t.revokedAt || (o.unopened && (t.acknowledgedAt || r.outcome === "accepted" || r.outcome === "signed"))) return false;
    t.revokedAt = new Date(Date.now()).toISOString(); // claimed before any await
    if (o.excused) t.excused = true;
    if (o.pausedBy) t.pausedBy = o.pausedBy;
    await this.setReferralOutcome(referralId, o.outcome, actor);
    return true;
  }
  private _suggestions: AiSuggestion[] = [];
  async addSuggestion(leadId: string, s: { source: string; fields: QualifierPatch; unmapped: Record<string, string>; transcript: AiSuggestion["transcript"] }) {
    if (!this.leads.has(leadId)) return null;
    const x: AiSuggestion = { id: uid(), leadId, createdAt: now(), ...s, status: "pending", reviewedBy: "", reviewedAt: null };
    this._suggestions.push(x);
    await this.record({ leadId, actor: s.source, action: "ai.suggestion_created", detail: { fields: Object.keys(s.fields).join(",") } });
    return x;
  }
  async suggestions(leadId: string) { return this._suggestions.filter((x) => x.leadId === leadId); }
  async reviewSuggestion(id: string, decision: "accept" | "reject", actor: string, edits?: QualifierPatch) {
    const x = this._suggestions.find((y) => y.id === id); if (!x) return "not_found" as const;
    if (x.status !== "pending") return "already_reviewed" as const;
    const kept: string[] = [];
    let changes = "";
    if (decision === "accept") {
      const patch = { ...(edits ?? x.fields) };
      const before = { ...this.leads.get(x.leadId)! };
      // The suggestion may be stale: it can never undo "already has a lawyer". Staff change that on the lead itself.
      if (before.represented === "yes" && patch.represented !== undefined && patch.represented !== "yes") { delete patch.represented; kept.push("represented"); }
      changes = auditChanges(before, patch);
      if (Object.keys(patch).length) await this.updateQualifier(x.leadId, patch, actor);
    }
    x.status = decision === "accept" ? "accepted" : "rejected"; x.reviewedBy = actor; x.reviewedAt = now();
    await this.record({ leadId: x.leadId, actor, action: decision === "accept" ? "ai.review_approved" : "ai.review_rejected", detail: { suggestionId: id, changes, kept: kept.join(",") } });
    return { ...x, kept };
  }
  private hits = new Map<string, { start: number; n: number }>();
  async allow(key: string, limit: number, windowSec: number) {
    const t = Date.now(), h = this.hits.get(key);
    if (!h || t - h.start >= windowSec * 1000) { this.hits.set(key, { start: t, n: 1 }); return true; }
    h.n += 1;
    return h.n <= limit;
  }
}

const g = globalThis as unknown as { __ffcStore?: LeadStore };
// FFC_LEADS_DATABASE_URL set -> Postgres (Neon); otherwise fake in-memory sample data.
export const store: LeadStore = (g.__ffcStore ??= usingDatabase() ? new DbStore() : new MemoryStore());
