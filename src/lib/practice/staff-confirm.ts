// A firm that took a referral by phone or email never clicks Acknowledge. An FFC admin records it here: the same
// acknowledge, the same lead fee, and the firm sees the lead in its portal afterwards.
import { withTxDb } from "@/db";
import { chargeLeadFee } from "../billing/ledger";
import { usingDatabase } from "../mode";
import type { Db } from "../repo/firm";
import { firmReferrals } from "../repo/referrals";
import { acknowledged } from "../routing/router";
import { store } from "../store";
import { referralState } from "./referral-state";

export const CONFIRM_METHODS = ["phone", "email"] as const;
export type ConfirmMethod = (typeof CONFIRM_METHODS)[number];

export async function confirmByStaff(leadId: string, referralId: string, staffId: string, how: ConfirmMethod, note: string): Promise<"ok" | "not_found" | "already" | "not_live" | "possible_spam"> {
  const lead = await store.get(leadId);
  const r = lead ? (await store.referrals(leadId)).find((x) => x.id === referralId) : undefined;
  if (!lead || !r) return "not_found";
  if (usingDatabase()) { // acknowledge, fee and audit in one transaction
    if ((await store.referralTrail(leadId)).get(r.id)?.revokedAt) return "not_live";
    const out = await withTxDb((d) => firmReferrals(d as unknown as Db, r.attorneyId).acknowledge(r.id, staffId, how));
    if (out === "ok") await store.addNote(leadId, staffId, `Firm confirmed by ${how}: ${note}`);
    return out === "window_closed" ? "not_live" : out;
  }
  if (lead.spamSuspect) return "possible_spam"; // no fee and no contact details until an admin clears the flag
  const st = referralState(r.id);
  if (st.revokedAt || (lead.status !== "sent_to_attorney" && lead.status !== "signed")) return "not_live";
  if (st.acknowledgedAt) return "already";
  st.acknowledgedAt = new Date(Date.now()).toISOString(); // claimed before any await
  st.confirmedBy = how;
  if (r.outcome === "pending") await store.setReferralOutcome(r.id, "accepted", staffId);
  await acknowledged(leadId, st.acknowledgedAt);
  await store.record({ leadId, actor: staffId, action: "referral.confirmed_by_staff", detail: { referralId, attorneyId: r.attorneyId, how } });
  await store.addNote(leadId, staffId, `Firm confirmed by ${how}: ${note}`); // free text stays out of the audit
  await chargeLeadFee(r, staffId);
  return "ok";
}
