// The firm's structured updates on an acknowledged referral. "Signed" moves the lead to Signed (and the signed-case
// fee follows from that); "signed" and "not signed" are final. SAMPLE MODE ONLY.
import { syncSigned } from "../billing/ledger";
import { store } from "../store";
import type { Referral, ReferralOutcome } from "../types";
import { firmUpdated, isFinal } from "./followups";
import { addMessage } from "./threads";

export const UPDATE_LABEL = { contacted: "Contacted client", consultation: "Consultation set", signed: "Signed / retained", not_signed: "Not signed", unreachable: "Unable to reach" } as const;
export type UpdateKind = keyof typeof UPDATE_LABEL;
/** Decline is only for a lead the firm has not accepted. After that the credit rules apply. */
export const DECLINE_AFTER_ACK = "Already accepted: record the outcome with a reason, or dispute the charge under Billing.";
export const NOT_SIGNED_REASONS = { no_case: "No viable case", client_declined: "The person chose not to hire us", other_lawyer: "The person went to another lawyer", conflict: "Conflict of interest", other: "Other" } as const;
const OUTCOME: Record<UpdateKind, ReferralOutcome> = { contacted: "accepted", consultation: "accepted", signed: "signed", not_signed: "declined", unreachable: "no_response" };

const day = (t: number) => new Date(t).toISOString().slice(0, 10);

export async function recordUpdate(r: Referral, kind: UpdateKind, date: string, reason: string, actor: string, author: string): Promise<"ok" | "final" | "bad_date" | "bad_reason" | "already_signed"> {
  if (isFinal(r)) return "final";
  const needsDate = kind === "contacted" || kind === "signed";
  // Not before the referral, not in the future (a day of slack either side for time zones).
  if ((needsDate || date) && !(/^\d{4}-\d{2}-\d{2}$/.test(date) && date >= day(Date.parse(r.sentAt) - 86_400_000) && date <= day(Date.now() + 86_400_000))) return "bad_date";
  if (kind === "not_signed" && !Object.hasOwn(NOT_SIGNED_REASONS, reason)) return "bad_reason";
  const lead = await store.get(r.leadId);
  if (kind === "signed" && lead?.status === "signed" && (await store.referrals(r.leadId)).some((x) => x.id !== r.id && x.outcome === "signed")) return "already_signed";
  await store.setReferralOutcome(r.id, OUTCOME[kind], actor);
  firmUpdated(r.id);
  const detail = kind === "not_signed" ? ` (${NOT_SIGNED_REASONS[reason as keyof typeof NOT_SIGNED_REASONS]})` : date ? ` on ${date}` : "";
  addMessage(r, "firm", author, `Update: ${UPDATE_LABEL[kind]}${detail}`); // staff see it in the thread and on the bell
  await store.record({ leadId: r.leadId, actor, action: "practice.outcome", detail: { referralId: r.id, update: kind, ...(date ? { date } : {}), ...(kind === "not_signed" ? { reason } : {}) } });
  if (kind === "signed" && lead?.status === "sent_to_attorney") await store.setStatus(r.leadId, "signed", actor, "sent_to_attorney");
  if (kind === "signed") await syncSigned(r.leadId, actor);
  return "ok";
}
