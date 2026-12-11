// Proof of what a person agreed to, and what they sent with it. Each record is sealed with SHA-256 over its canonical
// JSON, and the seal is also written to the audit log, so a later change to either one shows. No raw IP is kept.
import { createHash, createHmac, randomBytes } from "node:crypto";
import { devStubAllowed } from "./mode";
import type { AuditEvent, ConsentProof, Lead, SealedProof } from "./types";
import type { IntakeInput } from "./validate";

// The server key for every hash of personal data. Never rotate it: old records would stop matching. The built-in
// sample key exists only on a development server with fake data. No key = no hash at all, never a weaker one. A deploy
// without the key is stopped at build and start (lib/mode); if one runs anyway, the lead is still saved and says so.
const hashKey = () => process.env.FFC_IP_HASH_SALT || (devStubAllowed() ? "sample-only-salt" : "");
const digest = (v: string) => { const key = hashKey(); return key ? createHmac("sha256", key).update(v).digest("hex") : ""; };

/** Keyed, so an address cannot be found by trying every IP. */
/** The same keyed hash for any other personal value we only need to match, never read back. */
export const keyedHash = (v: string) => digest(v);

export const ipHash = (ip: string) => (ip ? digest(ip) : "");

const processKey = randomBytes(32);
/** An address or email as a rate-limit key: never the value itself. Without the server key it only holds within this process. */
// "rl|" keeps a rate-limit key from ever equalling the IP hash in a consent record.
export const rateKey = (v: string) => (v ? digest(`rl|${v}`) || createHmac("sha256", processKey).update(v).digest("hex") : "unknown").slice(0, 32);

/** The do-not-contact record that outlives an erasure. "" without the key. */
export const dncHash = (phone: string) => { const n = phone.replace(/\D/g, "").slice(-10); return n ? digest(`dnc|${n}`) : ""; };

// Personal details are sealed as keyed hashes. The values sit beside the record, outside the seal, so a deletion
// request can remove them and the record still verifies, and still matches the details if they are shown later.
const PII = ["name", "phone", "email", "where", "description", "otherPartyCompany"];
const plain = (field: string, v: string) => (field === "phone" ? v.replace(/\D/g, "").slice(-10) : field === "name" || field === "email" ? v.trim().toLowerCase().replace(/\s+/g, " ") : v.trim());
const piiHash = (leadId: string, field: string, v: string) => digest(`${leadId}|${field}|${plain(field, v)}`);
/** Was this the value they gave? Works after the value itself has been erased. */
export const piiMatches = (p: SealedProof, field: string, v: string) => Boolean(p.record.piiHashes[field]) && p.record.piiHashes[field] === piiHash(p.record.leadId, field, v);

function sealSplit(base: Omit<ConsentProof, "answers" | "piiHashes" | "piiNote">, said: Record<string, string>): SealedProof {
  const keyed = Boolean(hashKey());
  if (!keyed) console.error("!!! CONFIG: FFC_IP_HASH_SALT is not set. The lead is saved, but its consent record has no IP or personal-detail hashes.");
  const pii = Object.fromEntries(Object.entries(said).filter(([k]) => PII.includes(k)));
  const answers = Object.fromEntries(Object.entries(said).filter(([k]) => !PII.includes(k)));
  const piiHashes = keyed ? Object.fromEntries(Object.entries(pii).map(([k, v]) => [k, piiHash(base.leadId, k, v)])) : {};
  return { ...seal({ ...base, answers, piiHashes, piiNote: keyed ? "" : "pii not hashed" }), pii };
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
  return sealSplit({
    v: 1, kind: "consent", leadId, channel, language: input.source.lang, at,
    formId: web ? (input.formId || "website") : channel === "phone_agent" ? "phone-call" : "staff-entry",
    consentVersion: input.consentVersion, consentText: input.consentText,
    websiteTextMatches: web && input.senderText ? input.senderText === input.consentText : null,
    // No query or fragment: this is sealed, so a deletion request could never take a detail back out of it.
    pageUrl: web ? (input.consentPage || input.source.url).split(/[?#]/)[0] : "",
    ipHash: web ? ipHash(meta.ip) : "", ipNote: web && !hashKey() ? "ip not recorded" : "", userAgentFamily: web ? uaFamily(meta.userAgent) : "",
    previous: "",
  }, given({
      name: input.name, phone: input.phone, email: input.email, bestTime: input.bestTime, accidentType: input.accidentType, state: input.source.state,
      date: input.date, accidentWhen: input.accidentWhen, where: input.where, description: input.description, injured: input.injured, treatment: input.treatment,
      fault: input.fault, represented: input.represented, policeReport: input.policeReport, otherPartyType: input.otherPartyType, otherPartyCompany: input.otherPartyCompany,
  }));
}

/** Later answers (step 2 or chat) get their own sealed record, chained to the one before. Null when nothing was said. */
export function answersProof(lead: Lead, answers: Record<string, unknown>, formId: string, at: string): SealedProof | null {
  const { spamSuspect: _spam, ...rest } = answers; // eslint-disable-line @typescript-eslint/no-unused-vars
  const said = given(rest);
  const last = lead.consentProofs?.at(-1);
  if (!last || !Object.keys(said).length) return null;
  const { channel, language, consentVersion, consentText } = last.record;
  return sealSplit({ v: 1, kind: "answers", leadId: lead.id, channel, language, at, formId, consentVersion, consentText, websiteTextMatches: null, pageUrl: "", ipHash: "", ipNote: "", userAgentFamily: "", previous: last.hash }, said);
}

/** "ok" only when every record still matches its seal, the chain is whole and the audit log holds exactly these seals. */
export function verifyProofs(lead: Lead, audit: AuditEvent[]): "ok" | "mismatch" | "none" {
  const proofs = lead.consentProofs ?? [];
  const logged = audit.filter((e) => e.action === "consent.recorded").map((e) => e.detail.hash);
  if (!proofs.length) return logged.length ? "mismatch" : "none";
  const whole = proofs.every((p, i) => seal(p.record).hash === p.hash && p.record.leadId === lead.id && p.record.previous === (i ? proofs[i - 1].hash : "") && logged.includes(p.hash)
    && (p.record.piiNote === "pii not hashed" || Object.entries(p.pii ?? {}).every(([k, v]) => piiMatches(p, k, v)))); // erased is fine, altered is not
  return whole && logged.length === proofs.length ? "ok" : "mismatch";
}
