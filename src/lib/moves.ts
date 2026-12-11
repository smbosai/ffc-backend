// Which status changes are allowed. ONE table, used by the server (PATCH and referrals) and by the screens.
// Carlos, 2026-12-10: statuses move back and forth when things do not work out. Two guards protect data and the firm:
// "Sent to attorney" is reached only by recording a referral, and leaving Sent/Signed takes the lead away from the firm.
import { CREDIT_REASONS } from "./billing/reasons";
import { STATUS_LABEL, type Lead, type LeadStatus } from "./types";

export const MOVES: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ["contacted", "qualified", "closed_lost"],
  contacted: ["new", "qualified", "closed_lost"],
  qualified: ["new", "contacted", "closed_lost"],
  sent_to_attorney: ["new", "contacted", "qualified", "signed", "closed_lost"],
  signed: ["new", "contacted", "qualified", "sent_to_attorney", "closed_lost"], // to Sent = the referral still stands
  closed_lost: ["new", "contacted", "qualified"],
};

const withFirm = (s: LeadStatus) => s === "sent_to_attorney" || s === "signed";
/** This move takes the lead back from the firm(s) holding it. */
export const releasesFirm = (from: LeadStatus, to: LeadStatus) => withFirm(from) && !withFirm(to);
export const needsReason = (from: LeadStatus, to: LeadStatus) => from !== to && (to === "closed_lost" || releasesFirm(from, to));
export const MOVE_REASONS = {
  no_contact: "Could not reach the person", firm_declined: "The firm declined or could not help", not_a_fit: "Not a fit",
  changed_mind: "The person changed their mind", ...CREDIT_REASONS, other: "Other",
} as const;
export type MoveReason = keyof typeof MOVE_REASONS;

/**
 * Why `lead` cannot move to `to` with a plain status change, or null.
 * `system` is the server's rules qualifier and router, and the API never passes it. It may only: take a New lead
 * to Qualified (auditing the rule results), hand a Sent lead back to Qualified when no firm holds it, and move a
 * Contacted lead back to Qualified to assign it when it was held for a firm to open.
 */
export function moveError(lead: Pick<Lead, "status">, to: LeadStatus, by: "staff" | "system" = "staff"): string | null {
  if (lead.status === to) return null;
  if (by === "system") return to === "qualified" && (lead.status === "new" || lead.status === "sent_to_attorney" || lead.status === "contacted") ? null : "The system can only move a lead to Qualified.";
  if (MOVES[lead.status].includes(to)) return null;
  if (to === "sent_to_attorney") return "Use Refer: a lead is only marked sent when a referral is recorded.";
  return `A ${STATUS_LABEL[lead.status]} lead cannot move to ${STATUS_LABEL[to]}.${to === "signed" ? " It must be sent to an attorney first." : ""}`;
}

/** Why `lead` cannot be referred to an attorney right now, or null. (Consent, AI review and attorney checks are separate.) */
export function referBlock(lead: Pick<Lead, "status" | "represented"> & Partial<Pick<Lead, "spamSuspect">>): "possible_spam" | "represented" | "not_qualified" | null {
  if (lead.spamSuspect) return "possible_spam"; // no firm until an admin clears the flag
  if (lead.represented === "yes") return "represented";
  return lead.status === "qualified" || lead.status === "sent_to_attorney" ? null : "not_qualified";
}
export const REFER_BLOCK_TEXT = {
  possible_spam: "Flagged as possible spam. An admin must clear the flag before it can be referred.", represented: "This person already has a lawyer, so they cannot be referred.", not_qualified: "Mark the lead Qualified before referring it." } as const;
