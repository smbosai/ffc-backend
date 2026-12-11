// Staff add a phone NUMBER to do-not-contact (the lead may be erased, or never existed). Only the keyed hash is stored,
// the same one the by-number stop list already uses, so it blocks routing, referrals, calls, texts and emails exactly as
// a STOP does, for every lead that holds the number now or arrives later. Nothing here logs or audits the number.
import { dncHash } from "./consent-proof";
import { tellFirmsOfStop } from "./messaging/stop-notice";
import { cancelHold } from "./routing/router";
import { store } from "./store";

export const REASON_MAX = 200;

/** A US number as its 10 digits, or null. Accepts spaces, dashes, dots, brackets, a leading +1 or 1; rejects the rest. */
export function normalizeUs(raw: string): string | null {
  if (typeof raw !== "string" || raw.length > 40 || /[^\d\s()+.\-]/.test(raw)) return null;
  const digits = raw.replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (raw.includes("+") && !(digits.length === 11 && digits.startsWith("1"))) return null; // +44 and the like
  return /^[2-9]\d{2}[2-9]\d{6}$/.test(ten) ? ten : null; // area code and exchange never start with 0 or 1
}

/** The reason is kept in the audit log, which cannot be edited, so it must not hold a number, an email or a name field. */
export const reasonHasDetails = (reason: string) => /@|\d[\d\s().-]{5,}\d/.test(reason);

export type AddResult = "invalid_number" | "reason_has_details" | "no_key" | { result: "added" | "already"; leads: number };

export async function addNumberToStop(rawNumber: string, actor: string, rawReason: unknown): Promise<AddResult> {
  const ten = normalizeUs(rawNumber);
  if (!ten) return "invalid_number";
  const reason = typeof rawReason === "string" ? rawReason.trim().slice(0, REASON_MAX) : "";
  if (reasonHasDetails(reason)) return "reason_has_details";
  const hash = dncHash(ten);
  if (!hash) return "no_key"; // without the key the stop could not be written
  if (!(await store.addStop(hash, actor, reason))) return { result: "already", leads: 0 }; // adding twice changes nothing
  // Leads that hold this number now: a held automatic assignment ends, and a firm that has the lead is told. Nothing else
  // about them changes; staff decide the rest (the one-tap "Asked to stop" outcome also closes a lead).
  const leads = (await store.leadsWithNumber(ten)).filter((l) => !l.erasure);
  for (const l of leads) {
    await cancelHold(l.id, actor, "do_not_contact");
    await tellFirmsOfStop(l.id, actor);
  }
  return { result: "added", leads: leads.length };
}
