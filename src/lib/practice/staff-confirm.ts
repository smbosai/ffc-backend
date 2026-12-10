// A firm that took a referral by phone or email never clicks Acknowledge. An FFC admin records it here: the same
// acknowledge, the same lead fee, and the firm sees the lead in its portal afterwards. SAMPLE MODE ONLY.
import { chargeLeadFee } from "../billing/ledger";
import { acknowledged } from "../routing/router";
import { store } from "../store";
import { referralState } from "./referral-state";

export const CONFIRM_METHODS = ["phone", "email"] as const;
export type ConfirmMethod = (typeof CONFIRM_METHODS)[number];

export async function confirmByStaff(leadId: string, referralId: string, staffId: string, how: ConfirmMethod, note: string): Promise<"ok" | "not_found" | "already" | "not_live" | "possible_spam"> {
  const lead = await store.get(leadId);
  const r = lead ? (await store.referrals(leadId)).find((x) => x.id === referralId) : undefined;
  if (!lead || !r) return "not_found";
  if (lead.spamSuspect) return "possible_spam"; // no fee and no contact details until an admin clears the flag
  const st = referralState(r.id);
  if (st.revokedAt || (lead.status !== "sent_to_attorney" && lead.status !== "signed")) return "not_live";
  if (st.acknowledgedAt) return "already";
  st.acknowledgedAt = new Date(Date.now()).toISOString(); // claimed before any await
  st.confirmedBy = how;
  if (r.outcome === "pending") await store.setReferralOutcome(r.id, "accepted", staffId);
  acknowledged(leadId, st.acknowledgedAt);
  await store.record({ leadId, actor: staffId, action: "referral.confirmed_by_staff", detail: { referralId, attorneyId: r.attorneyId, how } });
  if (note) await store.addNote(leadId, staffId, `Firm confirmed by ${how}: ${note}`); // free text stays out of the audit
  await chargeLeadFee(r, staffId);
  return "ok";
}
