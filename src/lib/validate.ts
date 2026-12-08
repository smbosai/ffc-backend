import { consentText } from "./consent";
import { LANGS, STATUSES, type Lang, type LeadStatus } from "./types";

export type Result<T> = { ok: true; value: T } | { ok: false; error: string };

const str = (v: unknown, max = 500) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const oneOf = <T extends string>(v: unknown, allowed: readonly T[], fallback: T): T =>
  typeof v === "string" && (allowed as readonly string[]).includes(v) ? (v as T) : fallback;

export interface IntakeInput {
  name: string; phone: string; email: string; bestTime: "" | "morning" | "afternoon" | "evening";
  accidentType: string; date: string; where: string; description: string;
  injured: "yes" | "no" | ""; treatment: "yes" | "notyet" | "no" | ""; fault: "no" | "partly" | "unsure" | ""; represented: "yes" | "no" | "";
  consentVersion: string; consentText: string;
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
  const utm: Record<string, string> = {};
  for (const k of ["utm_source", "utm_medium", "utm_campaign", "utm_term", "utm_content", "gclid", "fbclid"]) {
    const v = str(s[k], 200);
    if (v) utm[k] = v;
  }
  return {
    ok: true,
    value: {
      name, phone, email,
      bestTime: oneOf(d.bestTime, ["", "morning", "afternoon", "evening"] as const, ""),
      accidentType: str(d.accidentType, 120) || str(d.type, 120),
      date: /^\d{4}-\d{2}-\d{2}$/.test(str(d.date, 10)) ? str(d.date, 10) : "",
      where: str(d.where, 200),
      description: str(d.desc ?? d.description, 4000),
      injured: oneOf(d.injured, ["", "yes", "no"] as const, ""),
      treatment: oneOf(d.treatment, ["", "yes", "notyet", "no"] as const, ""),
      fault: oneOf(d.fault, ["", "no", "partly", "unsure"] as const, ""),
      represented: oneOf(d.represented, ["", "yes", "no"] as const, ""),
      consentVersion,
      consentText: text,
      source: {
        url: str(s.url, 500), state: str(s.state, 2).toUpperCase(), city: str(s.city, 80),
        practice: str(s.practice, 80), lang: lang as "en" | "es", utm,
      },
    },
  };
}

export function parseStatus(v: unknown): LeadStatus | null {
  return typeof v === "string" && (STATUSES as readonly string[]).includes(v) ? (v as LeadStatus) : null;
}
