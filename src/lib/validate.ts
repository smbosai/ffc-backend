import { parseClickIds, type ClickIds } from "./click-ids";
import { consentText } from "./consent";
import { PRACTICE_SLUGS, STATES, practiceSlug } from "./practices";
import { SPAM_REASONS, type SpamSuspect, ACCIDENT_WHEN, FAULTS, LANGS, REFERRAL_METHODS, REFERRAL_OUTCOMES, SHAREABLE_FIELDS, STATUSES, SYSTEM_OUTCOMES, type Lang, type LeadStatus, type ReferralMethod, type ReferralOutcome, type ShareableField, type AccidentWhen, type Fault, type OtherPartyType } from "./types";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

export interface IntakeInput {
  name: string; phone: string; email: string; bestTime: "" | "morning" | "afternoon" | "evening";
  accidentType: string; date: string; where: string; description: string;
  policeReport: "yes" | "no" | "";
  injured: "yes" | "no" | ""; treatment: "yes" | "notyet" | "no" | ""; fault: Fault; represented: "yes" | "no" | "";
  accidentWhen?: AccidentWhen; otherPartyType?: OtherPartyType; otherPartyCompany?: string;
  spamSuspect?: SpamSuspect; // set by the website server; intake() ignores it from anyone else
  consentVersion: string; consentText: string;
  formId?: string; consentPage?: string; senderText?: string; // for the consent record
  clickIds?: ClickIds; // stored apart from the lead (see ./click-ids)
  source: { url: string; state: string; city: string; practice: string; lang: Lang; utm: Record<string, string> };
}

/** Accepts the website's current /api/lead payload (see GetStartedForm.tsx). */
export function parseIntake(data: unknown): Result<IntakeInput> {
  if (!data || typeof data !== "object") return { ok: false, error: "invalid_body" };
  const d = data as Record<string, unknown>;
  const name = str(d.name, 120);
  const phone = str(d.phone, 40);
  if (!name || !phone) return { ok: false, error: "missing_contact" };
  if (phone.replace(/\D/g, "").length < 7) return { ok: false, error: "invalid_phone" };
  const email = str(d.email, 200);
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { ok: false, error: "invalid_email" };
  if (d.consent !== true) return { ok: false, error: "consent_required" };
  const s0 = (d.source && typeof d.source === "object" ? d.source : {}) as Record<string, unknown>;
  const lang = d.lang ?? s0.lang;
  if (typeof lang !== "string" || !(LANGS as readonly string[]).includes(lang)) return { ok: false, error: "invalid_lang" };
  // consentText in the body is ignored on purpose: the stored wording comes from the server's version table.
  const consentVersion = str(d.consentVersion, 40);
  const text = consentText(consentVersion, lang as "en" | "es");
  if (!text) return { ok: false, error: "unknown_consent_version" };
  const s = (d.source && typeof d.source === "object" ? d.source : {}) as Record<string, unknown>;
  const utm = parseSource(s, d.attribution);
  return {
    ok: true,
    value: {
      name, phone, email,
      bestTime: oneOf(d.bestTime, ["", "morning", "afternoon", "evening"] as const, ""),
      accidentType: str(d.accidentType, 120) || str(d.type, 120),
      date: /^\d{4}-\d{2}-\d{2}$/.test(str(d.date, 10)) ? str(d.date, 10) : "",
      where: str(d.where, 200),
      description: str(d.desc ?? d.description, 4000),
      policeReport: oneOf(d.policeReport, ["", "yes", "no"] as const, ""),
      injured: oneOf(d.injured, ["", "yes", "no"] as const, ""),
      treatment: oneOf(d.treatment, ["", "yes", "notyet", "no"] as const, ""),
      fault: oneOf(d.fault, FAULTS, ""),
      represented: oneOf(d.represented, ["", "yes", "no"] as const, ""),
      ...parseNewAnswers(d),
      spamSuspect: parseSpam(d),
      consentVersion,
      consentText: text,
      formId: /^[a-z0-9-]{1,40}$/.test(str(d.formId, 40)) ? str(d.formId, 40) : "",
      consentPage: path(d.consentPage),
      senderText: str(d.consentText, 2000),
      clickIds: parseClickIds(d.source, d.attribution),
      source: {
        url: str(s.url, 500), state: /^[A-Za-z]{2}$/.test(str(s.state, 20)) ? str(s.state, 2).toUpperCase() : "", city: str(s.city, 80),
        practice: practiceSlug(str(s.practice, 80), str(d.accidentType, 120) || str(d.type, 120)), lang: lang as "en" | "es", utm,
      },
    },
  };
}

const path = (v: unknown) => { const p = str(v, 200).split(/[?#]/)[0]; return /^\/[^\s]*$/.test(p) ? p : ""; };

/** Campaign data, shown to staff. First touch wins over the form page's. */
function parseSource(s: Record<string, unknown>, attribution: unknown): Record<string, string> {
  const a = (attribution && typeof attribution === "object" ? attribution : {}) as Record<string, unknown>;
  const out: Record<string, string> = {};
  for (const from of [s, a]) {
    for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content"]) { const v = str(from[k], 100); if (v) out[k] = v; }
    for (const k of Object.keys(parseClickIds(from))) out[k] = "yes"; // presence only here; values go to clickIds
  }
  const landing = path(a.landing), referrer = str(a.referrer, 100).toLowerCase(), device = str(a.device, 10);
  if (landing) out.landing_page = landing;
  if (/^[a-z0-9.-]+\.[a-z]{2,}$/.test(referrer)) out.referrer_domain = referrer;
  if (["mobile", "tablet", "desktop"].includes(device)) out.device = device;
  return out;
}

// Only a real boolean true flags; nothing in a body can un-flag.
const parseSpam = (d: Record<string, unknown>): SpamSuspect => (d.spam_suspect === true ? (SPAM_REASONS.find((r) => r === d.spam_reason) ?? "unknown") : "");

function parseNewAnswers(d: Record<string, unknown>) {
  const otherPartyType = oneOf(d.otherPartyType, ["", "person", "company", "unsure"] as const, "");
  return {
    accidentWhen: oneOf(d.accidentWhen, ["", ...ACCIDENT_WHEN] as const, ""),
    otherPartyType,
    // One line, capped; kept only when they said it was a company.
    otherPartyCompany: otherPartyType === "company" ? str(typeof d.otherPartyCompany === "string" ? d.otherPartyCompany.replace(/[\u0000-\u001f\u007f]+/g, " ") : "", 120) : "",
  };
}

/** Step 2 of the website form: answers for a lead already saved at step 1. No contact name or phone, no consent. */
export function parseAnswers(data: Record<string, unknown>) {
  const state = str(data.state, 20).toUpperCase();
  const date = str(data.date, 10);
  const email = str(data.email, 200);
  return {
    injured: oneOf(data.injured, ["", "yes", "no"] as const, ""),
    represented: oneOf(data.represented, ["", "yes", "no"] as const, ""),
    fault: oneOf(data.fault, FAULTS, ""),
    accidentDate: /^\d{4}-\d{2}-\d{2}$/.test(date) ? date : "",
    state: (STATES as readonly string[]).includes(state) ? state : "",
    accidentType: str(data.accidentType, 120),
    description: str(data.desc, 4000),
    email: /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) ? email : "",
    bestTime: oneOf(data.bestTime, ["", "morning", "afternoon", "evening"] as const, ""),
    ...parseNewAnswers(data),
    spamSuspect: parseSpam(data), // reached only on the intake-secret path (see the leads route)
  };
}
export type Answers = ReturnType<typeof parseAnswers>;

export function parseStatus(v: unknown): LeadStatus | null {
  return typeof v === "string" && (STATUSES as readonly string[]).includes(v) ? (v as LeadStatus) : null;
}

const strList = (v: unknown, max = 100, len = 80): string[] | null =>
  Array.isArray(v) && v.length <= max && v.every((x) => typeof x === "string") ? [...new Set((v as string[]).map((x) => x.trim().slice(0, len)).filter(Boolean))] : null;

export interface AttorneyInput { firm: string; contactName: string; phone: string; email: string; states: string[]; cities: string[]; accidentTypes: string[]; languages: Lang[]; active: boolean; notes: string }

/** `partial` = PATCH: only the keys present are validated and returned. */
export function parseAttorney(data: unknown, partial = false): Result<Partial<AttorneyInput>> {
  if (!data || typeof data !== "object") return { ok: false, error: "invalid_body" };
  const d = data as Record<string, unknown>;
  const o: Partial<AttorneyInput> = {};
  const need = (k: string) => !partial || d[k] !== undefined;
  if (need("firm")) { const v = str(d.firm, 160); if (!v) return { ok: false, error: "missing_firm" }; o.firm = v; }
  for (const k of ["contactName", "phone", "email"] as const) if (d[k] !== undefined) o[k] = str(d[k], 200);
  if (d.notes !== undefined) o.notes = str(d.notes, 4000);
  if (d.active !== undefined) { if (typeof d.active !== "boolean") return { ok: false, error: "invalid_active" }; o.active = d.active; } else if (!partial) o.active = true;
  if (need("states")) { const l = strList(d.states, 60, 20)?.map((x) => x.toUpperCase()); if (!l?.length || !l.every((x) => (STATES as readonly string[]).includes(x))) return { ok: false, error: "invalid_states" }; o.states = l; }
  if (d.cities !== undefined || !partial) { const l = strList(d.cities ?? []); if (!l) return { ok: false, error: "invalid_cities" }; o.cities = l; }
  // "All types" is only ever said outright (allAccidentTypes: true, stored as an empty list), never implied by an empty one.
  if (d.accidentTypes !== undefined || d.allAccidentTypes !== undefined || !partial) {
    const l = strList(d.accidentTypes ?? []);
    if (!l || !l.every((x) => PRACTICE_SLUGS.includes(x)) || (d.allAccidentTypes !== undefined && typeof d.allAccidentTypes !== "boolean") || (d.allAccidentTypes === true && l.length)) return { ok: false, error: "invalid_accident_types" };
    if (d.allAccidentTypes !== true && l.length === 0) return { ok: false, error: "types_required" };
    o.accidentTypes = l;
  }
  if (need("languages")) { const l = strList(d.languages, 5, 20); if (!l?.length || !l.every((x) => (LANGS as readonly string[]).includes(x))) return { ok: false, error: "invalid_languages" }; o.languages = l as Lang[]; }
  if (partial && Object.keys(o).length === 0) return { ok: false, error: "nothing_to_update" };
  return { ok: true, value: o };
}

export interface ReferralInput { attorneyId: string; fields: ShareableField[] | null; method: ReferralMethod; note: string; alsoReason: string }
export function parseReferral(data: unknown): Result<ReferralInput> {
  if (!data || typeof data !== "object") return { ok: false, error: "invalid_body" };
  const d = data as Record<string, unknown>;
  const attorneyId = str(d.attorneyId, 60);
  if (!attorneyId) return { ok: false, error: "missing_attorney" };
  let fields: ShareableField[] | null = null;
  if (d.fields !== undefined) {
    const l = strList(d.fields, 40, 40);
    if (!l?.length || !l.every((x) => (SHAREABLE_FIELDS as readonly string[]).includes(x))) return { ok: false, error: "invalid_fields" };
    fields = l as ShareableField[];
  }
  return { ok: true, value: { attorneyId, fields, method: oneOf(d.method, REFERRAL_METHODS, "manual"), note: str(d.note, 2000), alsoReason: str(d.alsoReason, 200) } };
}

export const parseOutcome = (v: unknown): ReferralOutcome | null =>
  typeof v === "string" && (REFERRAL_OUTCOMES as readonly string[]).includes(v) && !SYSTEM_OUTCOMES.includes(v) ? (v as ReferralOutcome) : null;

export interface QualifierPatch { accidentType?: string; accidentDate?: string; state?: string; city?: string; injured?: "yes" | "no" | ""; treatment?: "yes" | "notyet" | "no" | ""; fault?: Fault; represented?: "yes" | "no" | ""; policeReport?: "yes" | "no" | ""; language?: Lang; bestTime?: "" | "morning" | "afternoon" | "evening" }
/** Staff/AI-entered answers to the basic NON-medical questions. No diagnoses, no records. */
export function parseQualifier(d: Record<string, unknown>): Result<QualifierPatch> {
  const o: QualifierPatch = {};
  const yn = ["", "yes", "no"] as const;
  const pick = <K extends keyof QualifierPatch>(k: K, allowed: readonly string[]) => {
    if (d[k] === undefined) return true;
    if (typeof d[k] !== "string" || !allowed.includes(d[k] as string)) return false;
    (o as Record<string, unknown>)[k] = d[k]; return true;
  };
  if (d.accidentType !== undefined) o.accidentType = str(d.accidentType, 120);
  if (d.city !== undefined) o.city = str(d.city, 80);
  if (d.state !== undefined) { const v = str(d.state, 20).toUpperCase(); if (v && !(STATES as readonly string[]).includes(v)) return { ok: false, error: "invalid_state" }; o.state = v; }
  if (d.accidentDate !== undefined) { const v = str(d.accidentDate, 10); if (v && !/^\d{4}-\d{2}-\d{2}$/.test(v)) return { ok: false, error: "invalid_date" }; o.accidentDate = v; }
  if (!pick("injured", yn) || !pick("represented", yn) || !pick("policeReport", yn) || !pick("treatment", ["", "yes", "notyet", "no"]) || !pick("fault", FAULTS) || !pick("language", LANGS) || !pick("bestTime", ["", "morning", "afternoon", "evening"])) return { ok: false, error: "invalid_answer" };
  return { ok: true, value: o };
}
