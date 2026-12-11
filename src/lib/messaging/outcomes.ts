// The firm's structured updates on an acknowledged referral. "Signed" moves the lead to Signed (and the signed-case
// fee follows from that); "signed" and "not signed" are final. SAMPLE MODE ONLY.
import { syncSigned } from "../billing/ledger";
import { store } from "../store";
import type { Referral } from "../types";
import { firmUpdated, isFinal } from "./followups";
import { checkUpdate, DECLINE_AFTER_ACK, NOT_SIGNED_REASONS, OUTCOME_OF, UPDATE_LABEL, updateText, type UpdateKind } from "./update-rules";
import { addMessage } from "./threads";

export { checkUpdate, DECLINE_AFTER_ACK, NOT_SIGNED_REASONS, OUTCOME_OF, UPDATE_LABEL, updateText, type UpdateKind };

export async function recordUpdate(r: Referral, kind: UpdateKind, date: string, reason: string, actor: string, author: string): Promise<"ok" | "final" | "bad_date" | "bad_reason" | "already_signed"> {
  if (isFinal(r)) return "final";
  const bad = checkUpdate(r.sentAt, kind, date, reason);
  if (bad) return bad;
  const lead = await store.get(r.leadId);
  if (kind === "signed" && lead?.status === "signed" && (await store.referrals(r.leadId)).some((x) => x.id !== r.id && x.outcome === "signed")) return "already_signed";
  await store.setReferralOutcome(r.id, OUTCOME_OF[kind], actor);
  firmUpdated(r.id);
  addMessage(r, "firm", author, updateText(kind, date, reason)); // staff see it in the thread and on the bell
  await store.record({ leadId: r.leadId, actor, action: "practice.outcome", detail: { referralId: r.id, update: kind, ...(date ? { date } : {}), ...(kind === "not_signed" ? { reason } : {}) } });
  if (kind === "signed" && lead?.status === "sent_to_attorney") await store.setStatus(r.leadId, "signed", actor, "sent_to_attorney");
  if (kind === "signed") await syncSigned(r.leadId, actor);
  return "ok";
}
