// A person asks us to delete their details. Erases them from the lead and every linked duplicate and from everything
// that copied them; keeps ids, dates, status, ledger rows, the consent seal and the audit log. Admin only.
// [COUNSEL] retention periods, and what a firm that already holds the lead must do, are not decided.
import { eraseDisputeText } from "./billing/ledger";
import { dncHash } from "./consent-proof";
import { containsContact, eraseThreads } from "./messaging/threads";
import { eraseCalls } from "./phone/store";
import { eraseFirmNotes } from "./practice/store";
import { eraseChat } from "./qualifier/chat-session";
import { cancelHold } from "./routing/router";
import { isLiveReferral, store } from "./store";
import type { DeletionRequest, Lead } from "./types";

export type DeletionResult = "not_found" | "already" | "no_key" | "note_has_details" | { erased: number; firms: string[]; toCheck: string[] };

export async function deleteOnRequest(leadId: string, actor: string, request: DeletionRequest): Promise<DeletionResult> {
  const lead = await store.get(leadId);
  if (!lead) return "not_found";
  if (lead.erasure) return "already";
  if (!dncHash("5550000000")) return "no_key"; // without the key the do-not-contact record would be lost
  const members = await store.caseOf(leadId);
  const note = request.note.toLowerCase();
  if (members.some((m) => containsContact(request.note, m) || (m.name && note.includes(m.name.toLowerCase())))) return "note_has_details";

  // Found before erasing: afterwards nothing links them. Another name may be another person, so staff decide.
  const mine = new Set(members.map((m) => m.id));
  const others = new Map<string, Lead>();
  for (const m of members) for (const o of [...(await store.duplicateCandidates(m.id)), ...(await store.relatedLeads(m.id))]) if (!mine.has(o.id) && !o.erasure) others.set(o.id, o);

  const numbers = members.map((m) => m.phone);
  const firms = new Set<string>();
  for (const m of members) {
    const referrals = await store.referrals(m.id);
    const holding = referrals.filter(isLiveReferral).map((r) => r.firm);
    await cancelHold(m.id, actor, "do_not_contact");
    await store.eraseLead(m.id, actor, request);
    eraseThreads(referrals.map((r) => r.id));
    eraseFirmNotes(referrals.map((r) => r.id));
    eraseDisputeText(m.id);
    eraseChat(m.id);
    if (holding.length) {
      holding.forEach((f) => firms.add(f));
      await store.addNote(m.id, actor, `URGENT: deletion request. ${holding.join(", ")} holds this lead: tell the firm. Counsel decides what the firm must do.`);
    }
  }
  eraseCalls(numbers);
  for (const id of others.keys()) await store.addNote(id, actor, `URGENT: a deletion request was handled for a request with the same phone or email (lead ${leadId.slice(0, 8)}). Check whether it covers this one too.`);
  return { erased: members.length, firms: [...firms], toCheck: [...others.keys()] };
}
