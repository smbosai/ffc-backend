// Proof of what a person agreed to, and what they sent with it. Each record is sealed with SHA-256 over its canonical
// JSON, and the seal is also written to the audit log, so a later change to either one shows. No raw IP is kept.
import { createHash, createHmac } from "node:crypto";
import type { AuditEvent, ConsentProof, Lead, SealedProof } from "./types";
import type { IntakeInput } from "./validate";

/** Keyed, so the address cannot be found by trying every IP. No key in production = no hash, never the address. */
export function ipHash(ip: string): string {
  const salt = process.env.FFC_IP_HASH_SALT || process.env.BETTER_AUTH_SECRET || (process.env.NODE_ENV === "production" ? "" : "sample-only-salt");
  return ip && salt ? createHmac("sha256", salt).update(ip).digest("hex") : "";
}

export function uaFamily(ua: string): string {
  if (!ua) return "";
  const browser = /FBAN|FBAV/.test(ua) ? "Facebook app" : /Instagram/.test(ua) ? "Instagram app" : /Edg(e|A|iOS)?\//.test(ua) ? "Edge" : /SamsungBrowser/.test(ua) ? "Samsung Internet" : /Firefox|FxiOS/.test(ua) ? "Firefox" : /Chrome|CriOS/.test(ua) ? "Chrome" : /Safari/.test(ua) ? "Safari" : "Other";
  const os = /iPhone|iPad|iPod/.test(ua) ? "iOS" : /Android/.test(ua) ? "Android" : /Windows/.test(ua) ? "Windows" : /Mac OS X/.test(ua) ? "macOS" : /Linux/.test(ua) ? "Linux" : "other";
  return `${browser} on ${os}`;
}

/** The same record always gives the same text: keys sorted at every level. */
export function canonical(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonical).join(",")}]`;
  if (v && typeof v === "object") return `{${Object.keys(v).filter((k) => (v as Record<string, unknown>)[k] !== undefined).sort().map((k) => `${JSON.stringify(k)}:${canonical((v as Record<string, unknown>)[k])}`).join(",")}}`;
  return JSON.stringify(v ?? null);
}
export const seal = (record: ConsentProof): SealedProof => ({ record, hash: createHash("sha256").update(canonical(record)).digest("hex") });

const given = (o: Record<string, unknown>) => Object.fromEntries(Object.entries(o).filter(([, v]) => typeof v === "string" && v !== "")) as Record<string, string>;

export function consentProof(leadId: string, input: IntakeInput, channel: Lead["source"]["channel"], meta: { ip: string; userAgent: string }, at: string): SealedProof {
  const web = channel === "website"; // for a call or staff entry the address and browser are the staff member's, not the person's
  return seal({
    v: 1, kind: "consent", leadId, channel, language: input.source.lang, at,
    formId: web ? (input.formId || "website") : channel === "phone_agent" ? "phone-call" : "staff-entry",
    consentVersion: input.consentVersion, consentText: input.consentText,
    websiteTextMatches: web && input.senderText ? input.senderText === input.consentText : null,
    pageUrl: web ? (input.consentPage || input.source.url) : "",
    ipHash: web ? ipHash(meta.ip) : "", userAgentFamily: web ? uaFamily(meta.userAgent) : "",
    answers: given({
      name: input.name, phone: input.phone, email: input.email, bestTime: input.bestTime, accidentType: input.accidentType, state: input.source.state,
      date: input.date, accidentWhen: input.accidentWhen, where: input.where, description: input.description, injured: input.injured, treatment: input.treatment,
      fault: input.fault, represented: input.represented, policeReport: input.policeReport, otherPartyType: input.otherPartyType, otherPartyCompany: input.otherPartyCompany,
    }),
    previous: "",
  });
}

/** Later answers (step 2 or chat) get their own sealed record, chained to the one before. Null when nothing was said. */
export function answersProof(lead: Lead, answers: Record<string, unknown>, formId: string, at: string): SealedProof | null {
  const { spamSuspect: _spam, ...rest } = answers; // eslint-disable-line @typescript-eslint/no-unused-vars
  const said = given(rest);
  const last = lead.consentProofs?.at(-1);
  if (!last || !Object.keys(said).length) return null;
  const { channel, language, consentVersion, consentText } = last.record;
  return seal({ v: 1, kind: "answers", leadId: lead.id, channel, language, at, formId, consentVersion, consentText, websiteTextMatches: null, pageUrl: "", ipHash: "", userAgentFamily: "", answers: said, previous: last.hash });
}

/** "ok" only when every record still matches its seal, the chain is whole and the audit log holds exactly these seals. */
export function verifyProofs(lead: Lead, audit: AuditEvent[]): "ok" | "mismatch" | "none" {
  const proofs = lead.consentProofs ?? [];
  const logged = audit.filter((e) => e.action === "consent.recorded").map((e) => e.detail.hash);
  if (!proofs.length) return logged.length ? "mismatch" : "none";
  const whole = proofs.every((p, i) => seal(p.record).hash === p.hash && p.record.leadId === lead.id && p.record.previous === (i ? proofs[i - 1].hash : "") && logged.includes(p.hash));
  return whole && logged.length === proofs.length ? "ok" : "mismatch";
}
