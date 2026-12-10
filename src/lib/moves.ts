// Which status changes are allowed. ONE table, used by the server (PATCH and referrals) and by the screens.
// PROPOSED rules: nothing restricted status changes before this. Change them here.
import { STATUS_LABEL, type Lead, type LeadStatus } from "./types";

/** Plain status changes. "Sent to attorney" is never one of them: only recording a referral sets it. */
export const MOVES: Record<LeadStatus, readonly LeadStatus[]> = {
  new: ["contacted", "closed_lost"],
  contacted: ["new", "qualified", "closed_lost"],
  qualified: ["contacted", "closed_lost"],
  sent_to_attorney: ["qualified", "signed", "closed_lost"], // back to Qualified = the attorney declined
  signed: ["sent_to_attorney"], // undo a mistake
  closed_lost: ["contacted"], // reopen
};

/**
 * Why `lead` cannot move to `to` with a plain status change, or null.
 * `system` is the server's rules qualifier and router, and the API never passes it. It may only: take a New lead
 * straight to Qualified (auditing the rule results), and hand a Sent lead back to Qualified when no firm holds it.
 */
export function moveError(lead: Pick<Lead, "status">, to: LeadStatus, by: "staff" | "system" = "staff"): string | null {
  if (lead.status === to) return null;
  if (by === "system") return to === "qualified" && (lead.status === "new" || lead.status === "sent_to_attorney") ? null : "The system can only move a lead to Qualified.";
  if (lead.status === "signed" && to === "sent_to_attorney") return null;
  if (to === "sent_to_attorney") return "Use Refer: a lead is only marked sent when a referral is recorded.";
  if (MOVES[lead.status].includes(to)) return null;
  const hint = to === "qualified" ? " Mark it Contacted first." : to === "signed" ? " It must be sent to an attorney first." : "";
  return `A ${STATUS_LABEL[lead.status]} lead cannot move to ${STATUS_LABEL[to]}.${hint}`;
}

/** Why `lead` cannot be referred to an attorney right now, or null. (Consent, AI review and attorney checks are separate.) */
export function referBlock(lead: Pick<Lead, "status" | "represented">): "represented" | "not_qualified" | null {
  if (lead.represented === "yes") return "represented";
  return lead.status === "qualified" || lead.status === "sent_to_attorney" ? null : "not_qualified";
}
export const REFER_BLOCK_TEXT = { represented: "This person already has a lawyer, so they cannot be referred.", not_qualified: "Mark the lead Qualified before referring it." } as const;
