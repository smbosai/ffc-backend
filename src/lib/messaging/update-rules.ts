// The rules of a firm's structured update, for both stores. PURE on purpose: the database store imports them, so this
// file must not import anything that reaches lib/store (that would be a cycle).
import type { Referral, ReferralOutcome } from "../types";

export const isFinal = (r: Pick<Referral, "outcome">) => ["signed", "declined", "expired", "withdrawn"].includes(r.outcome);
export const UPDATE_LABEL = { contacted: "Contacted client", consultation: "Consultation set", signed: "Signed / retained", not_signed: "Not signed", unreachable: "Unable to reach" } as const;
export type UpdateKind = keyof typeof UPDATE_LABEL;
/** Decline is only for a lead the firm has not accepted. After that the credit rules apply. */
export const DECLINE_AFTER_ACK = "Already accepted: record the outcome with a reason, or dispute the charge under Billing.";
export const NOT_SIGNED_REASONS = { no_case: "No viable case", client_declined: "The person chose not to hire us", other_lawyer: "The person went to another lawyer", conflict: "Conflict of interest", other: "Other" } as const;
export const OUTCOME_OF: Record<UpdateKind, ReferralOutcome> = { contacted: "accepted", consultation: "accepted", signed: "signed", not_signed: "declined", unreachable: "no_response" };

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

/** What is wrong with an update, or null. Not before the referral, not in the future (a day of slack for time zones). */
export function checkUpdate(sentAt: string | Date, kind: UpdateKind, date: string, reason: string): "bad_date" | "bad_reason" | null {
  const needsDate = kind === "contacted" || kind === "signed";
  if ((needsDate || date) && !(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= day(new Date(sentAt).getTime() - 86_400_000) && date <= day(Date.now() + 86_400_000))) return "bad_date";
  return kind === "not_signed" && !Object.hasOwn(NOT_SIGNED_REASONS, reason) ? "bad_reason" : null;
}
export const updateText = (kind: UpdateKind, date: string, reason: string) =>
  `Update: ${UPDATE_LABEL[kind]}${kind === "not_signed" ? ` (${NOT_SIGNED_REASONS[reason as keyof typeof NOT_SIGNED_REASONS]})` : date ? ` on ${date}` : ""}`;

export const FOLLOW_UP_HOURS = [48, 7 * 24, 30 * 24, 60 * 24]; // after the firm acknowledges
export const PROMPT = "How is this lead going? Please record an update: contacted, consultation set, signed, not signed, or unable to reach.";
export const NUDGE = "FaultFreeClaims is asking for an update on this lead.";
