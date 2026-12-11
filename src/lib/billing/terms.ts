// What a firm pays, in versions. SAMPLE MODE ONLY (in memory, no migration). A version is never edited: a new one
// supersedes it. Money is whole cents. Flat fees only: there is deliberately no percentage anywhere (fee splitting).
// [COUNSEL] every price here needs legal review per state before real use.
import { createHash } from "node:crypto";
import { usingDatabase } from "../mode";
import { PRACTICES, STATES } from "../practices";
import { ALWAYS_CREDITED, CREDIT_REASONS } from "./reasons";

export const billingOn = () => !usingDatabase() && process.env.NODE_ENV !== "production";
/** The signed-case fee exists in sample mode ONLY. Hard-off in code with a database or in production: counsel decides. */
export const signedFeeOn = () => !usingDatabase() && process.env.NODE_ENV !== "production";
export const SIGNED_FEE_WARNING = "Requires counsel approval per state";

/** Settings. Each version stores its own values, so a firm is always billed by what it accepted. */
export const BILLING_DEFAULTS = { billingDay: 1, dueDays: 15, prorate: true, creditReasons: Object.keys(CREDIT_REASONS) };
/** New terms give the firm this much warning, unless an admin gives a reason for less (audited). */
export const NOTICE_DAYS = 7;

export interface Override { state: string; practice: string; leadFeeCents: number | null; signedFeeCents: number | null } // "" = any
export interface TermsInput {
  effectiveOn: string; leadFeeCents: number; signedFeeCents: number; monthlyFeeCents: number; monthlyStart: string; monthlyEnd: string;
  billingDay: number; dueDays: number; prorate: boolean; creditReasons: string[]; overrides: Override[]; notes: string;
}
/** alwaysCredited is the policy list as it stood at publishing: the text of a version never changes afterwards. */
export interface Terms extends TermsInput { attorneyId: string; version: number; createdAt: string; createdBy: string; alwaysCredited?: string[] }
/** What every version without its own list was published with. Never edit. */
const FIRST_ALWAYS_CREDITED = ["client_has_lawyer", "do_not_contact"];
export interface Acceptance { attorneyId: string; version: number; memberId: string; at: string; ip: string; userAgent: string; textHash: string }

const today = (now = Date.now()) => new Date(now).toISOString().slice(0, 10); // UTC
export const money = (cents: number) => `${cents < 0 ? "-" : ""}$${(Math.abs(cents) / 100).toFixed(2)}`;

const SAMPLE_BASE: TermsInput = { effectiveOn: "2026-01-01", leadFeeCents: 10000, signedFeeCents: 50000, monthlyFeeCents: 0, monthlyStart: "", monthlyEnd: "", ...BILLING_DEFAULTS, overrides: [], notes: "SAMPLE amounts, not a price list." };
const policyNow = () => [...ALWAYS_CREDITED];
const g = globalThis as unknown as { __ffcTerms?: { terms: Terms[]; accepted: Acceptance[]; pins: Map<string, number> } };
function state() {
  if (!g.__ffcTerms) {
    g.__ffcTerms = { terms: [], accepted: [], pins: new Map() };
    // The fake firms have sample terms. Firm 5 has not accepted them, so the screens show what that looks like.
    for (let n = 1; n <= 5; n++) {
      const t: Terms = { ...SAMPLE_BASE, monthlyFeeCents: n === 2 ? 25000 : 0, monthlyStart: n === 2 ? "2026-01-01" : "", attorneyId: `sample-attorney-${n}`, alwaysCredited: policyNow(), version: 1, createdAt: "2026-01-01T12:00:00.000Z", createdBy: "sample" };
      g.__ffcTerms.terms.push(t);
      if (n !== 5) g.__ffcTerms.accepted.push({ attorneyId: t.attorneyId, version: 1, memberId: `sample-member-owner${n}`, at: t.createdAt, ip: "", userAgent: "sample", textHash: textHash(t) });
    }
  }
  return g.__ffcTerms;
}

export const termsFor = (attorneyId: string) => state().terms.filter((t) => t.attorneyId === attorneyId).sort((a, b) => a.version - b.version);
export const termsVersion = (attorneyId: string, version: number) => termsFor(attorneyId).find((t) => t.version === version) ?? null;
export const inForce = (attorneyId: string, now?: number) => termsFor(attorneyId).filter((t) => t.effectiveOn <= today(now)).at(-1) ?? null;
export const acceptanceOf = (attorneyId: string, version: number) => state().accepted.find((a) => a.attorneyId === attorneyId && a.version === version) ?? null;

/** May this firm be sent new leads? Only if the version in force today has been accepted. With billing off, yes. */
export function termsOk(attorneyId: string, now?: number): boolean {
  if (!billingOn()) return true;
  const t = inForce(attorneyId, now);
  return Boolean(t && acceptanceOf(attorneyId, t.version));
}

/** A version still to come that the owner has not accepted: the deadline to show them. */
export function upcomingTerms(attorneyId: string, now?: number): { version: number; effectiveOn: string } | null {
  if (!billingOn()) return null;
  const t = termsFor(attorneyId).find((x) => x.effectiveOn > today(now) && !acceptanceOf(attorneyId, x.version));
  return t ? { version: t.version, effectiveOn: t.effectiveOn } : null;
}

/** The words the owner accepts. Their hash is stored with the acceptance. */
export function termsText(t: TermsInput & { version: number; alwaysCredited?: string[] }): string {
  const fee = (o: Override) => [o.state || "any state", o.practice || "any accident type", o.leadFeeCents === null ? "" : `lead ${money(o.leadFeeCents)}`, o.signedFeeCents === null ? "" : `signed case ${money(o.signedFeeCents)}`].filter(Boolean).join(", ");
  return [
    `Terms version ${t.version}, effective ${t.effectiveOn}.`,
    `Fee per referred lead you acknowledge: ${money(t.leadFeeCents)}.`,
    t.signedFeeCents || t.overrides.some((o) => o.signedFeeCents) ? `Flat fee per signed case: ${money(t.signedFeeCents)}. ${SIGNED_FEE_WARNING}.` : "No fee per signed case.",
    t.monthlyFeeCents ? `Monthly fee: ${money(t.monthlyFeeCents)} from ${t.monthlyStart}${t.monthlyEnd ? ` to ${t.monthlyEnd}` : ""}${t.prorate ? ", part months charged by the day" : ""}.` : "No monthly fee.",
    ...t.overrides.map((o) => `Different price for ${fee(o)}.`),
    `Invoiced on day ${t.billingDay} of the month, due in ${t.dueDays} days.`,
    `A lead we withdraw after you acknowledged it is credited if the reason is: ${[...new Set([...t.creditReasons, ...(t.alwaysCredited ?? FIRST_ALWAYS_CREDITED)])].join(", ").replaceAll("_", " ") || "none"}. Otherwise it stays billable.`,
    t.notes,
    "Sample data. Not a contract; pricing needs legal review in each state before real use.",
  ].filter(Boolean).join("\n");
}
export const textHash = (t: TermsInput & { version: number; alwaysCredited?: string[] }) => createHash("sha256").update(termsText(t)).digest("hex");

const cents = (v: unknown) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 10_000_000 ? (v as number) : null);
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v));
const int = (v: unknown, min: number, max: number, dflt: number) => (v === undefined ? dflt : Number.isInteger(v) && (v as number) >= min && (v as number) <= max ? (v as number) : null);

export const noticeReason = (b: Record<string, unknown>) => (typeof b.noticeReason === "string" ? b.noticeReason.trim().slice(0, 200) : "");

/** Reads a new version from a request. Returns an error code instead when something is wrong. */
export function parseTerms(b: Record<string, unknown>, attorneyId: string, now = Date.now(), history: Terms[] = termsFor(attorneyId), signed = signedFeeOn()): TermsInput | string {
  const last = history.at(-1);
  if (!isDate(b.effectiveOn) || b.effectiveOn < today(now) || (last && b.effectiveOn < last.effectiveOn)) return "effective_date"; // never backdated
  const leadFeeCents = cents(b.leadFeeCents ?? 0), signedFeeCents = cents(b.signedFeeCents ?? 0), monthlyFeeCents = cents(b.monthlyFeeCents ?? 0);
  if (leadFeeCents === null || signedFeeCents === null || monthlyFeeCents === null) return "amount";
  const billingDay = int(b.billingDay, 1, 28, BILLING_DEFAULTS.billingDay), dueDays = int(b.dueDays, 0, 90, BILLING_DEFAULTS.dueDays);
  if (billingDay === null || dueDays === null) return "billing_settings";
  const monthlyStart = monthlyFeeCents ? (isDate(b.monthlyStart) ? b.monthlyStart : b.effectiveOn) : "";
  const monthlyEnd = monthlyFeeCents && isDate(b.monthlyEnd) ? b.monthlyEnd : "";
  if (monthlyEnd && monthlyEnd < monthlyStart) return "monthly_dates";
  const overrides: Override[] = [];
  for (const raw of Array.isArray(b.overrides) ? b.overrides.slice(0, 50) : []) {
    const o = (raw ?? {}) as Record<string, unknown>;
    const st = String(o.state ?? ""), practice = String(o.practice ?? "");
    const lead = o.leadFeeCents == null ? null : cents(o.leadFeeCents), signed = o.signedFeeCents == null ? null : cents(o.signedFeeCents);
    if ((!st && !practice) || (st && !(STATES as readonly string[]).includes(st)) || (practice && !PRACTICES.some((p) => p.slug === practice))) return "override";
    if ((o.leadFeeCents != null && lead === null) || (o.signedFeeCents != null && signed === null) || (lead === null && signed === null)) return "override";
    overrides.push({ state: st, practice, leadFeeCents: lead, signedFeeCents: signed });
  }
  if (!signed && (signedFeeCents || overrides.some((o) => o.signedFeeCents))) return "signed_fee_off";
  const chosen = Array.isArray(b.creditReasons) ? b.creditReasons : BILLING_DEFAULTS.creditReasons;
  const creditReasons = Object.keys(CREDIT_REASONS).filter((k) => ALWAYS_CREDITED.includes(k) || chosen.includes(k)); // known codes only
  // A firm already receiving leads gets notice. (With no terms in force it receives nothing, so there is nothing to protect.)
  if (history.some((t) => t.effectiveOn <= today(now)) && b.effectiveOn < today(now + NOTICE_DAYS * 86_400_000) && !noticeReason(b)) return "notice_required";
  return { effectiveOn: b.effectiveOn, leadFeeCents, signedFeeCents, monthlyFeeCents, monthlyStart, monthlyEnd, billingDay, dueDays, prorate: b.prorate !== false, creditReasons, overrides, notes: typeof b.notes === "string" ? b.notes.trim().slice(0, 1000) : "" };
}

export function addTerms(attorneyId: string, input: TermsInput, createdBy: string): Terms {
  const t: Terms = { ...input, alwaysCredited: policyNow(), attorneyId, createdBy, createdAt: new Date().toISOString(), version: (termsFor(attorneyId).at(-1)?.version ?? 0) + 1 };
  state().terms.push(t);
  return t;
}

/** The versions an owner may accept now: the one in force and any later one. */
export const acceptable = (attorneyId: string, version: number, now?: number) => version >= (inForce(attorneyId, now)?.version ?? 1) && Boolean(termsVersion(attorneyId, version));

export function addAcceptance(a: Omit<Acceptance, "at">): boolean {
  if (acceptanceOf(a.attorneyId, a.version)) return false;
  state().accepted.push({ ...a, at: new Date().toISOString() });
  return true;
}

/** A referral keeps the price in force (and accepted) when it was sent. */
export function pinTerms(referralId: string, attorneyId: string) {
  const t = billingOn() ? inForce(attorneyId) : null;
  if (t) state().pins.set(referralId, t.version);
}
/** Is this reason written in the version itself? If not, a credit for it is FFC policy added since. */
export const namesReason = (t: Terms, reason: string) => t.creditReasons.includes(reason) || (t.alwaysCredited ?? FIRST_ALWAYS_CREDITED).includes(reason);
export const pinnedTerms = (referralId: string, attorneyId: string) => termsVersion(attorneyId, state().pins.get(referralId) ?? 0);

/** The price for this lead: the most specific override (state and type, then state, then type), else the base fee. */
export function feeFor(t: Terms, kind: "leadFeeCents" | "signedFeeCents", st: string, practice: string): number {
  const fits = t.overrides.filter((o) => o[kind] !== null && (!o.state || o.state === st) && (!o.practice || o.practice === practice));
  const rank = (o: Override) => (o.state ? 2 : 0) + (o.practice ? 1 : 0);
  return fits.sort((a, b) => rank(b) - rank(a))[0]?.[kind] ?? t[kind];
}
