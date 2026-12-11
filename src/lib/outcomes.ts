// Two things staff can hear on a call that must act at once: "I have a lawyer" and "stop contacting me". One tap each.
// A note would not do it (a note keeps a held lead's automatic assignment).
import type { CreditReason } from "./billing/reasons";
import { tellFirmsOfStop, tellStaffAboutLinked } from "./messaging/stop-notice";
import { isLive } from "./types";
import { releasesFirm } from "./moves";
import { cancelHold, withdraw } from "./routing/router";
import { store } from "./store";

const holding = async (leadId: string) => {
  const trail = await store.referralTrail(leadId);
  return (await store.referrals(leadId)).filter((r) => isLive(r.outcome) && !trail.get(r.id)?.revokedAt);
};

export const OUTCOMES = { has_lawyer: "client_has_lawyer", asked_to_stop: "do_not_contact" } as const satisfies Record<string, CreditReason>;
export type Outcome = keyof typeof OUTCOMES;

/** `takeBack`: staff said yes to taking the lead back from the firm(s) named in the "firm_has_it" answer. */
export async function recordOutcome(leadId: string, outcome: Outcome, actor: string, takeBack = false): Promise<"ok" | "not_found" | "signed" | "conflict" | { firms: string[] }> {
  const lead = await store.get(leadId);
  if (!lead) return "not_found";
  const reason = OUTCOMES[outcome], from = lead.status; // kept: the in-memory store changes `lead` in place
  // A signed client's lawyer is the firm we sent them to.
  if (outcome === "has_lawyer" && from === "signed") return "signed";
  const live = from === "signed" ? [] : await holding(leadId);
  // A lawyer may be the very firm that has the lead, so nothing is written until staff say yes. A stop is written at once.
  if (live.length && !takeBack && outcome === "has_lawyer") return { firms: live.map((r) => r.firm) };
  // What they said is recorded first, so nothing after it can lose it. Do-not-contact goes by phone number.
  const log = () => store.record({ leadId, actor, action: "lead.outcome_recorded", detail: { outcome } });
  if (outcome === "asked_to_stop") {
    if (!lead.doNotContact) { await store.record({ leadId, actor, action: "sms.opt_out", detail: { channel: "staff" } }); await log(); await tellStaffAboutLinked(leadId, "stop", actor); } // logged even if the firm keeps the lead
    await tellFirmsOfStop(leadId, actor); // now, so it is not lost if staff leave the screen before deciding
  } else if (lead.represented !== "yes") { await store.updateQualifier(leadId, { represented: "yes" }, actor); await tellStaffAboutLinked(leadId, "lawyer", actor); }
  if (live.length && !takeBack) return { firms: live.map((r) => r.firm) };
  await cancelHold(leadId, actor, reason);
  // A signed case stays with its firm: we stop contacting the person, we do not take their case away.
  if (from !== "closed_lost" && from !== "signed") {
    const detail = { from, to: "closed_lost", reason };
    const release = live.length || releasesFirm(from, "closed_lost") ? detail : undefined;
    const out = await store.setStatus(leadId, "closed_lost", actor, from, release);
    if (out === "conflict" || !out) return "conflict";
    if (release) await withdraw(leadId, actor, detail); // the firm is credited
    await store.record({ leadId, actor, action: "lead.move_reason", detail });
  }
  if (outcome === "has_lawyer") await log();
  return "ok";
}

/** "Has a lawyer", and staff leave the lead with its firm (it may well be that firm): nothing changes, but it is on record. */
export async function noteKeptWithFirm(leadId: string, actor: string): Promise<boolean> {
  const live = await holding(leadId);
  if (!live.length) return false;
  await store.addNote(leadId, actor, `Said they have a lawyer. Left with ${live.map((r) => r.firm).join(", ")}: check whether that is their lawyer.`);
  await store.record({ leadId, actor, action: "lead.outcome_recorded", detail: { outcome: "has_lawyer", left: "with_firm" } });
  return true;
}
