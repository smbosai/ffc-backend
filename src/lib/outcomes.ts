// Two things staff can hear on a call that must act at once: "I have a lawyer" and "stop contacting me". One tap each.
// A note would not do it (a note keeps a held lead's automatic assignment).
import type { CreditReason } from "./billing/reasons";
import { releasesFirm } from "./moves";
import { cancelHold, withdraw } from "./routing/router";
import { store } from "./store";

export const OUTCOMES = { has_lawyer: "client_has_lawyer", asked_to_stop: "do_not_contact" } as const satisfies Record<string, CreditReason>;
export type Outcome = keyof typeof OUTCOMES;

export async function recordOutcome(leadId: string, outcome: Outcome, actor: string): Promise<"ok" | "not_found" | "signed" | "conflict"> {
  const lead = await store.get(leadId);
  if (!lead) return "not_found";
  const reason = OUTCOMES[outcome], from = lead.status; // kept: the in-memory store changes `lead` in place
  // A signed client's lawyer is the firm we sent them to.
  if (outcome === "has_lawyer" && from === "signed") return "signed";
  // What they said is recorded first, so nothing after it can lose it. Do-not-contact goes by phone number.
  if (outcome === "asked_to_stop") { if (!lead.doNotContact) await store.record({ leadId, actor, action: "sms.opt_out", detail: { channel: "staff" } }); }
  else if (lead.represented !== "yes") await store.updateQualifier(leadId, { represented: "yes" }, actor);
  await cancelHold(leadId, actor, reason);
  // A signed case stays with its firm: we stop contacting the person, we do not take their case away.
  if (from !== "closed_lost" && from !== "signed") {
    const out = await store.setStatus(leadId, "closed_lost", actor, from);
    if (out === "conflict" || !out) return "conflict";
    const detail = { from, to: "closed_lost", reason };
    if (releasesFirm(from, "closed_lost")) await withdraw(leadId, actor, detail); // the firm is credited
    await store.record({ leadId, actor, action: "lead.move_reason", detail });
  }
  await store.record({ leadId, actor, action: "lead.outcome_recorded", detail: { outcome } });
  return "ok";
}
