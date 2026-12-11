// Data model for the leads app. Mirrors the website's /get-started payload.
// PII: every Lead field is sensitive. Never log a lead body.

export const STATUSES = ["new", "contacted", "qualified", "sent_to_attorney", "signed", "closed_lost"] as const;
export type LeadStatus = (typeof STATUSES)[number];

export const STATUS_LABEL: Record<LeadStatus, string> = {
  new: "New",
  contacted: "Contacted",
  qualified: "Qualified",
  sent_to_attorney: "Sent to attorney",
  signed: "Signed",
  closed_lost: "Closed – lost",
};

export const LANGS = ["en", "es"] as const;
export type Lang = (typeof LANGS)[number];

export type YesNo = "yes" | "no" | "";
export type Treatment = "yes" | "notyet" | "no" | "";
// What the person said about fault. The website asks "was it mostly the OTHER side's fault?", so "yes" is stored as
// other_side_mostly, which does NOT mean they were fault-free. "no" = not at all their fault (staff confirmed it, or the
// old form's "Was it your fault? No"). "partly"/"unsure" are older values, read as partly_me / not_sure.
export const FAULTS = ["", "no", "other_side_mostly", "partly_me", "mostly_me", "not_sure", "partly", "unsure"] as const;
export type Fault = (typeof FAULTS)[number];
export const FAULT_LABEL: Record<Fault, string> = { "": "", no: "Not their fault at all", other_side_mostly: "Mostly the other side", partly_me: "Partly their own", mostly_me: "Mostly their own", not_sure: "Not sure", partly: "Partly their own", unsure: "Not sure" };
export const ACCIDENT_WHEN = ["week", "month", "year", "older"] as const; // used when no exact date is given
export type AccidentWhen = (typeof ACCIDENT_WHEN)[number] | "";
export type OtherPartyType = "person" | "company" | "unsure" | "";
export const WHEN_LABEL = { week: "Within the last week", month: "Within the last month", year: "Within the last year", older: "Over a year ago", "": "" } as const;
export const OTHER_PARTY_LABEL = { person: "A person", company: "A company or business", unsure: "Not sure", "": "" } as const;

// Why the website thought a submission might be automated. "unknown" = flagged with a reason we do not know: still held.
export const SPAM_REASONS = ["honeypot", "too_fast"] as const;
export type SpamSuspect = (typeof SPAM_REASONS)[number] | "unknown" | "";
export const SPAM_LABEL: Record<SpamSuspect, string> = { "": "", honeypot: "filled a hidden field", too_fast: "sent in under 2 seconds", unknown: "flagged by the website" };
export const SPAM_CLEAR_REASONS = { reached_them: "Reached the person", details_check_out: "The details check out", other: "Other" } as const;

export interface Consent {
  given: boolean;
  version: string; // id in src/lib/consent.ts
  text: string; // exact wording of that version, copied at intake (TCPA)
  ip: string;
  userAgent: string;
  at: string; // ISO timestamp (server time)
  sourceUrl: string; // page it was given on
}

export interface Source {
  url: string;
  state: string; // 2-letter code, may be ""
  city: string;
  practice: string;
  lang: Lang;
  utm: Partial<Record<"utm_source" | "utm_medium" | "utm_campaign" | "utm_term" | "utm_content" | "gclid" | "gbraid" | "wbraid" | "fbclid" | "landing_page" | "referrer_domain" | "device", string>>;
  channel: "website" | "call" | "phone_agent" | "ai_qualifier" | "manual"; // phone_agent: a person typed it in during a call
}

export interface Lead {
  id: string;
  createdAt: string;
  updatedAt: string;
  duplicateOf?: string; // id of the first lead of the same person: together they are one case
  relatedTo?: string; // shares a phone or email with that lead but a different name: likely the same crash, own case
  filledFrom?: Record<string, { ref: string; at: string }>; // answers taken from a second request, per field. Staff only
  consentProofs?: SealedProof[];
  erasure?: Erasure; // personal details were erased on request
  chatEngaged?: boolean; // they wrote or tapped something in the chat
  doNotContact?: boolean; // read from store.isDoNotContact(phone)
  newAfterStop?: string; // a new request from a number that asked to stop on this date: held until staff clear it
  status: LeadStatus;
  // contact
  name: string;
  phone: string;
  email: string;
  bestTime: "" | "morning" | "afternoon" | "evening";
  language: Lang;
  // accident
  accidentType: string;
  state: string;
  city: string;
  accidentDate: string; // YYYY-MM-DD or ""
  where: string;
  description: string;
  injured: YesNo;
  treatment: Treatment;
  fault: Fault;
  represented: YesNo; // already has a lawyer
  policeReport: YesNo;
  accidentWhen: AccidentWhen;
  otherPartyType: OtherPartyType; // informational: not used for routing yet
  otherPartyCompany: string; // PII-adjacent: a firm sees it only after acknowledging
  spamSuspect: SpamSuspect; // "" = not flagged. A flagged lead is held for staff and can reach no firm
  qualifiedAt: string | null; // when the basic non-medical questions were completed
  qualifiedBy: "" | "form" | "ai" | "staff";
  consent: Consent;
  source: Source;
}

export interface Note {
  id: string;
  leadId: string;
  author: string;
  body: string;
  createdAt: string;
}

export type AuditAction = "lead.created" | "lead.listed" | "lead.viewed" | "lead.status_changed" | "lead.updated" | "note.added" | "staff.created" | "staff.role_changed" | "staff.password_changed" | "staff.password_reset" | "staff.deactivated" | "staff.reactivated" | "attorney.created" | "attorney.updated" | "referral.created" | "referral.outcome" | "ai.suggestion_created" | "ai.review_approved" | "ai.review_rejected" | "auth.dev_bypass" | "lead.rules_checked" | "lead.assigned" | "lead.queued" | "conversion.exported" | "conversion.settings" | "practice.login" | "practice.invited" | "practice.joined" | "practice.member_deactivated" | "practice.member_reactivated" | "practice.listed" | "practice.viewed" | "practice.acknowledged" | "practice.declined" | "practice.outcome" | "practice.note" | "practice.revoked" | "lead.move_reason" | "firm.paused" | "firm.resumed" | "billing.terms_published" | "billing.terms_accepted" | "billing.charged" | "billing.credited" | "billing.voided" | "billing.signer_unclear" | "referral.confirmed_by_staff" | "message.sent" | "followup.prompted" | "followup.nudged" | "billing.disputed" | "billing.dispute_resolved" | "phone.presence" | "phone.answered" | "phone.declined" | "phone.ended" | "phone.disposition" | "sms.opt_out" | "lead.spam_cleared" | "firm.schedule_changed" | "referral.override" | "lead.warm_call_done" | "lead.auto_assign_cancelled" | "invoice.drafted" | "invoice.changed" | "invoice.issued" | "invoice.paid" | "invoice.voided" | "invoice.credited" | "invoice.payment_unmatched" | "chat.engaged" | "lead.duplicate_linked" | "lead.merged" | "lead.unmerged" | "lead.related_linked" | "lead.outcome_recorded" | "firm.notified_stop" | "consent.recorded" | "consent.pii_erased" | "alert.sent" | "alert.reminder" | "alert.staff" | "alert.link_opened" | "alert.prefs" | "alert.settings" | "onboarding.step" | "onboarding.decided" | "license.verified" | "license.revoked" | "license.task_closed" | "onboarding.profile_requested" | "onboarding.profile_decided" | "lead.manual_mode" | "spend.saved" | "spend.removed" | "call.matched" | "call.numbers_saved" | "firm.notified_deletion" | "lead.erased" | "dnc.hashed" | "dnc.cleared" | "lead.held_stop" | "staff.two_factor_enrolled" | "staff.two_factor_reset" | "practice.two_factor_enrolled" | "practice.two_factor_reset" | "practice.two_factor_locked" | "practice.devices_signed_out" | "ops.settings" | "account.signin_device" | "practice.password_reset" | "practice.password_changed";

export interface AuditEvent {
  id: string;
  leadId: string | null; // null for list-level and attorney events
  actor: string; // staff user id, or "intake"
  action: AuditAction;
  detail: Record<string, string>; // field names / status values only, never PII values
  at: string;
}

export interface LeadFilters {
  includeTest?: boolean; // smoke-test leads are left out unless asked: only the inbox shows them
  status?: LeadStatus;
  state?: string;
  practice?: string; // practice slug, e.g. "car-accidents"
  language?: Lang;
}

// ---- Attorney clients and referrals. We CONNECT/REFER leads; we are not a law firm.
export const REFERRAL_METHODS = ["email", "phone", "portal", "manual"] as const;
export type ReferralMethod = (typeof REFERRAL_METHODS)[number];
export const REFERRAL_OUTCOMES = ["pending", "accepted", "declined", "signed", "no_response", "expired", "withdrawn"] as const; // no_response = the firm could not reach the person
/** Set only by the server when it takes a lead back (router, or staff moving it out of Sent/Signed). */
export const SYSTEM_OUTCOMES: readonly string[] = ["expired", "withdrawn"];
export type ReferralOutcome = (typeof REFERRAL_OUTCOMES)[number];
/** The firm still holds the lead (pending, accepted, signed, or still trying to reach the person). */
export const isLive = (outcome: ReferralOutcome) => !["declined", "expired", "withdrawn"].includes(outcome);
/**
 * One live referral per lead and firm, ever. A second FIRM at the same time needs an admin's reason (`alsoReason`);
 * the router never gives one, so it never adds a second live referral.
 */
/** Why a second firm too. A fixed list: it goes into the permanent audit log. */
export const ALSO_REASONS = { person_asked: "The person asked for another firm", separate_claim: "A separate kind of claim", co_counsel: "The firms work together", first_unresponsive: "The first firm is not responding" } as const;
/** The only ways a stop is lifted. A web form or chat is deliberately not one. */
export const STOP_LIFT_VERIFICATIONS = { inbound_call: "Inbound call from that number", inbound_text: "Inbound text from that number", spoke_confirmed: "Spoke with the person, identity confirmed" } as const;
export const liveBlock = (existing: { attorneyId: string; outcome: ReferralOutcome }[], attorneyId: string, alsoReason?: string) => {
  const live = existing.filter((r) => isLive(r.outcome));
  return live.some((r) => r.attorneyId === attorneyId) ? ("already_referred" as const) : live.length && !alsoReason ? ("other_firm" as const) : null;
};

/** Lead fields that may be shared with an attorney firm. Anything else is never copied. */
export const SHAREABLE_FIELDS = ["name", "phone", "email", "bestTime", "language", "accidentType", "state", "city", "accidentDate", "where", "description", "injured", "treatment", "fault", "represented", "policeReport", "accidentWhen", "otherPartyType", "otherPartyCompany"] as const;
export type ShareableField = (typeof SHAREABLE_FIELDS)[number];
/** Shared by default; free-text `description` must be ticked on purpose. */
export const DEFAULT_SHARED: ShareableField[] = SHAREABLE_FIELDS.filter((f) => f !== "description");

export interface Attorney {
  id: string;
  createdAt: string;
  firm: string;
  contactName: string;
  phone: string;
  email: string;
  states: string[]; // 2-letter codes; required, at least one
  cities: string[]; // city slugs; empty = every city in those states
  accidentTypes: string[]; // empty = every type
  languages: Lang[]; // at least one
  active: boolean;
  notes: string;
}

export const DELETION_REQUESTERS = { person: "the person", representative: "their representative", guardian: "a parent or guardian" } as const;
export const DELETION_CHANNELS = { phone: "by phone", email: "by email", letter: "by letter", in_person: "in person" } as const;
export const DELETION_VERIFICATIONS = { callback: "called the number on file", email_reply: "replied from the email on file", details: "matched details they gave", documents: "checked ID or authority documents" } as const;
export interface DeletionRequest {
  requestedBy: keyof typeof DELETION_REQUESTERS; channel: keyof typeof DELETION_CHANNELS; verification: keyof typeof DELETION_VERIFICATIONS;
  note: string; neverContact: boolean;
}
// Codes only: what staff typed goes into an ordinary note, which can itself be erased.
export type Erasure = Omit<DeletionRequest, "note"> & { at: string; by: string };
export const ERASED_NAME = "Deleted on request";
export const ERASED_TEXT = "[erased on request]";
/** Lead fields that hold personal details (also the keys blanked in what was shared with a firm). */
export const PERSONAL_FIELDS = ["name", "phone", "email", "where", "description", "otherPartyCompany"] as const;

export interface ConsentProof {
  v: 1; kind: "consent" | "answers"; leadId: string; channel: string; formId: string; language: string; at: string;
  consentVersion: string; consentText: string; websiteTextMatches: boolean | null; pageUrl: string; ipHash: string; ipNote: string; userAgentFamily: string;
  answers: Record<string, string>; // nothing personal
  piiHashes: Record<string, string>; piiNote: string; previous: string; // previous: the hash of the record before this one
}
export interface SealedProof { record: ConsentProof; hash: string; pii?: Record<string, string> /* erasable, outside the seal */ }

export interface Referral {
  id: string;
  leadId: string;
  attorneyId: string;
  firm: string;
  sentAt: string;
  sentBy: string;
  method: ReferralMethod;
  sharedFields: ShareableField[];
  snapshot: Record<string, string>; // exactly what was shared, as of sentAt
  outcome: ReferralOutcome;
  outcomeAt: string | null;
  note: string;
}

// ---- AI qualifier suggestions. The AI never writes to the lead: it proposes, staff accept or edit.
/** Fields whose old/new values are safe to put in the audit trail (enums and dates; no free text). */
const AUDIT_VALUES = ["accidentType", "accidentDate", "state", "injured", "treatment", "fault", "represented", "policeReport", "language"];
export function auditChanges(before: object, patch: object): string {
  const b = before as Record<string, unknown>;
  return Object.entries(patch).filter(([k, v]) => String(b[k] ?? "") !== String(v ?? ""))
    .map(([k, v]) => (AUDIT_VALUES.includes(k) ? `${k}: ${b[k] || "(empty)"} -> ${v || "(empty)"}` : `${k}: changed`)).join("; ");
}
export type SuggestionStatus = "pending" | "accepted" | "rejected";
export interface AiSuggestion {
  id: string; leadId: string; createdAt: string;
  source: string; // audit actor / prompt version, e.g. "ai:qualifier-v1"
  fields: import("./validate").QualifierPatch; // proposed values, already validated
  unmapped: Record<string, string>; // heard but no field exists yet (e.g. fault "mostly"); read-only for staff
  transcript: { role: "ai" | "lead"; template?: string; text: string }[]; // REDACTED, sensitive: staff only
  status: SuggestionStatus; reviewedBy: string; reviewedAt: string | null;
}

// Fixed codes, so a reason can never carry contact details into the audit.
export const MERGE_REASONS = { confirmed_by_phone: "Confirmed on a call", same_accident: "Same details, same accident" } as const;
// "Same person (name differs)": an admin overrides the name rule for a related pair.
export const NAME_DIFFERS_REASONS = { nickname_or_typo: "Nickname or spelling", confirmed_by_phone: "Confirmed on a call" } as const;
export const UNMERGE_REASONS = { different_person: "A different person", wrong_match: "Linked by mistake" } as const;

/** Taking a referral back. `unopened`: only if the firm has not acknowledged it (decided as it is claimed). */
export type Revoke = { outcome: "withdrawn" | "expired" | "declined"; reason?: string; excused?: boolean; pausedBy?: "ffc" | "firm"; unopened?: boolean };
export type ReferralTrail = { acknowledgedAt: string | null; revokedAt: string | null; confirmedBy: string };

export const LIST_PAGE = 500; // the staff lead list shows this many at a time
