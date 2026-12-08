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
export type Fault = "no" | "partly" | "unsure" | "";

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
  utm: Partial<Record<"utm_source" | "utm_medium" | "utm_campaign" | "utm_term" | "utm_content" | "gclid" | "fbclid", string>>;
  channel: "website" | "call" | "ai_qualifier" | "manual";
}

export interface Lead {
  id: string;
  createdAt: string;
  updatedAt: string;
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
  represented: YesNo;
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

export type AuditAction = "lead.created" | "lead.listed" | "lead.viewed" | "lead.status_changed" | "lead.updated" | "note.added";

export interface AuditEvent {
  id: string;
  leadId: string | null; // null for list-level events
  actor: string; // staff user id, or "intake"
  action: AuditAction;
  detail: Record<string, string>; // field names / status values only, never PII values
  at: string;
}

export interface LeadFilters {
  status?: LeadStatus;
  state?: string;
  accidentType?: string;
  language?: Lang;
}
