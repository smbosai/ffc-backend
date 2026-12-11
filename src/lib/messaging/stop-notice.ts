// The person asked us to stop and a firm still has their lead: the firm is told that, and nothing else.
import { withTxDb } from "../../db";
import { usingDatabase } from "../mode";
import { referralState } from "../practice/referral-state";
import type { Db } from "../repo/firm";
import { postNotice } from "../repo/threads";
import { practicesOn } from "../practice/store";
import { store } from "../store";
import { isLive } from "../types";
import { addMessage, thread } from "./threads";

// [COUNSEL] to confirm this wording.
export const STOP_NOTICE = "The person we referred to you has asked FaultFreeClaims to stop contacting them. Please take this into account in how you contact them.";

/** Once per referral, on every referral a firm still holds. */
export async function tellFirmsOfStop(leadId: string, actor: string): Promise<void> {
  if (usingDatabase()) return void (await withTxDb((d) => postNotice(d as unknown as Db, leadId, STOP_NOTICE, "firm.notified_stop", actor)));
  if (!practicesOn()) return;
  for (const r of await store.referrals(leadId)) {
    if (!isLive(r.outcome) || referralState(r.id).revokedAt || thread(r.id).some((m) => m.body === STOP_NOTICE)) continue;
    addMessage(r, "system", "FaultFreeClaims", STOP_NOTICE); // posted before any await
    await store.record({ leadId, actor, action: "firm.notified_stop", detail: { referralId: r.id, attorneyId: r.attorneyId } });
  }
}

/** The same person's other requests are not changed by this (a shared phone is possible): staff are told to check. */
export async function tellStaffAboutLinked(leadId: string, how: "lawyer" | "stop", actor: string): Promise<void> {
  for (const other of await store.caseOf(leadId))
    if (other.id !== leadId && (await store.referrals(other.id)).length)
      await store.addNote(other.id, actor, `URGENT: a linked request from this person ${how === "lawyer" ? "says they have a lawyer" : "asked not to be contacted"}. Check the referral on this lead.`);
}

// [COUNSEL] to confirm this wording, and what the firm must do.
export const DELETION_NOTICE = "The person we referred to you has asked FaultFreeClaims to delete their details. FaultFreeClaims will be in touch about this referral.";

/** A deletion request: every firm that opened the lead is told that, and nothing else. */
export async function tellFirmsOfDeletion(leadId: string, actor: string): Promise<void> {
  if (usingDatabase()) return void (await withTxDb((d) => postNotice(d as unknown as Db, leadId, DELETION_NOTICE, "firm.notified_deletion", actor)));
  if (!practicesOn()) return;
  for (const r of await store.referrals(leadId)) {
    if (!isLive(r.outcome) || referralState(r.id).revokedAt || thread(r.id).some((m) => m.body === DELETION_NOTICE)) continue;
    addMessage(r, "system", "FaultFreeClaims", DELETION_NOTICE); // posted before any await
    await store.record({ leadId, actor, action: "firm.notified_deletion", detail: { referralId: r.id, attorneyId: r.attorneyId } });
  }
}
